package fm.duet.player;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.media.*;
import android.media.session.*;
import android.os.*;
import android.widget.Toast;
import org.json.*;
import java.util.*;
import java.io.*;
import static fm.duet.player.Music.*;

public class Playback extends Service {
    final class Local extends Binder { Playback get(){return Playback.this;} }
    final Local binder=new Local();
    @Override public IBinder onBind(Intent i){return binder;}
    Runnable observer;
    List<Music> library,queue;
    Music song;
    String room="";
    final Map<String,android.net.Uri> deviceFiles=new HashMap<>();
    boolean stopped,extraEnabled;
    // Temporary candidates from this device's WebView only. Never part of a room snapshot.
    private final Map<String,List<String>> streams=new HashMap<>();
    private long streamExpiry;
    private String quality="High";
    private int attempt,fadeSeconds=-1;
    private String retryId="";
    private boolean transientLoss;
    private int blockedRevision=-1;
    private String blockedRoom="";
    private void blockAutomaticRetry(){
        if(room.isEmpty())return;
        blockedRevision=revision;blockedRoom=room;
    }
    private boolean blocked(){
        return !room.isEmpty()&&blockedRoom.equals(room)&&blockedRevision==revision;
    }
    private String tone="Flat";
    private void readStreams(JSONObject command){
        streams.clear();
        if(!extraEnabled)return;
        JSONObject local=command.optJSONObject("localAudio");
        if(local==null)return;
        String selected=command.optString("id"),following=nextFor(selected);
        for(Music t:queue){
            if(!t.extra()||!t.id.equals(selected)&&!t.id.equals(following))continue;
            JSONArray opts=local.optJSONArray(t.id);
            if(opts==null)continue;
            List<String> candidates=new ArrayList<>();
            for(int i=0;i<Math.min(3,opts.length());i++){
                String url=opts.optString(i);
                if(validAudio(url)&&!candidates.contains(url))candidates.add(url);
            }
            if(!candidates.isEmpty())streams.put(t.id,candidates);
        }
        streamExpiry=clock()+90000;
    }
    private String nextFor(String id){
        for(int i=0;i<queue.size();i++)if(queue.get(i).id.equals(id))return queue.get((i+1)%queue.size()).id;
        return "";
    }
    private String candidate(Music t,int index){
        List<String> rows=streams.get(t.id);
        return clock()<streamExpiry&&rows!=null&&index<rows.size()?rows.get(index):null;
    }
    private boolean waitingForSource(Music t){return t.extra()&&!extraEnabled||t.lab()&&!labEnabled(this);}
    void sourceChanged(){
        if(nextSong!=null&&nextSong.lab())cancelNext();
        checkRecoverySources();
        if(song!=null&&song.lab()){
            blockedRevision=-1;
            if(!labEnabled(this))apply(song,position(),false);
        }
    }
    String restore(){
        if(!started)return "";
        JSONObject state=snapshot("restore");
        try{
            state.put("repeat",repeat).put("until",until);
            // This object goes only to our local activity, never into a room request.
            if(!room.isEmpty())state.put("sessionKey",identity).put("chatKey",chatKey);
            JSONArray files=new JSONArray();
            for(Music entry:queue)if(entry.device()&&deviceFiles.containsKey(entry.id))files.put(entry.id);
            state.put("availableFiles",files);
        }
        catch(JSONException ignored){}
        return state.toString();
    }
    boolean playing,ready,repeat,shuffle,busy,offline;
    private boolean started,alive=true,focusHeld;
    // Hold a prepared decoder at the requested position until the common
    // monotonic deadline. Neither a slow resolver nor a stale ready reply
    // can move another track or restart a paused room.
    private long startDue;
    private boolean together,prime,needReady;
    private int ackRevision=-1,ackAttempts;
    private final Runnable startTimer=this::checkStart;
    private void clearStart(){
        main.removeCallbacks(startTimer);
        prime=needReady=false;startDue=0;
    }
    private void planStart(long delay,boolean pending,boolean ack){
        clearStart();
        if(delay<=0||room.isEmpty())return;
        prime=pending;needReady=ack;
        startDue=clock()+Math.min(delay,10000);
        main.postDelayed(startTimer,Math.min(delay,10000));
    }
    private void checkStart(){
        main.removeCallbacks(startTimer);
        if(startDue==0||!alive||!playing||room.isEmpty())return;
        long left=startDue-clock();
        if(left<=0){
            long deadline=startDue;
            clearStart();since=deadline;
            if(ready&&!transientLoss&&player!=null){
                if(!player.isPlaying())player.start();
                scheduleTrim();publish();
            }
            return;
        }
        if(needReady&&ready&&!buffering&&!seekPending&&!transientLoss&&player!=null&&
           (!song.online()||player.bufferedMs()>=2200||duration()-position()<=2500)){
            if(ackRevision!=revision){ackRevision=revision;ackAttempts=0;}
            if(ackAttempts<3){
                needReady=false;ackAttempts++;
                final String targetRoom=room,key=identity;
                final int rev=revision;
                net.execute(()->{
                    try{
                        json(ENDPOINT,new JSONObject().put("action","ready").put("code",targetRoom).put("revision",rev),key);
                    }catch(Exception e){
                        main.post(()->{
                            if(alive&&room.equals(targetRoom)&&revision==rev&&startDue>clock()&&ackAttempts<3){
                                needReady=true;main.postDelayed(startTimer,250);
                            }
                        });
                    }
                });
            }
        }
        main.postDelayed(startTimer,needReady?Math.min(left,110):left);
    }
    private int anchor;
    private long since;
    RoomAlerts roomAlerts;
    ChatAlerts chatAlerts;
    private int socialVersion;
    private ListeningLog listening;
    private boolean allowStats;
    private String chatKey="";
    void history(boolean on){allowStats=on;if(!on)listening.read(true);sample(true);}
    private final Runnable sampleTime=()->sample(true);
    private void sample(boolean schedule){
        main.removeCallbacks(sampleTime);
        if(listening==null||!allowStats)return;
        boolean active=alive&&ready&&playing&&!transientLoss&&player!=null;
        try{listening.observe(active?song:null,active?position():0,clock());}
        catch(IllegalStateException e){listening.observe(null,0,clock());}
        if(schedule&&active)main.postDelayed(sampleTime,5000);
    }
    String statistics(boolean clear){sample(true);return listening.read(clear);}
    private final RoomTiming timing=new RoomTiming();
    private boolean buffering,seekPending,stretchSupported=true;
    private long seekStarted;
    private float rate=1f;
    private void speed(float wanted){
        if(!ready||player==null||Math.abs(rate-wanted)<.001f||!stretchSupported)return;
        try{
            player.setSpeed(wanted);
            rate=wanted;updateSession();
        }catch(RuntimeException unsupported){stretchSupported=false;}
    }
    private void seek(int target,boolean correction){
        int end=duration();
        if(end>1)target=Math.min(target,end-1);
        speed(1f);seekStarted=clock();
        if(correction){
            timing.sought(seekStarted);
            settleUntil=seekStarted+16000;
        }else timing.reset();
        seekPending=true;
        player.seekTo(Math.max(0,target));
    }
    boolean advancing(){return startDue==0&&playing&&ready&&!buffering&&!transientLoss&&(!seekPending||clock()-seekStarted>1800);}
    private final Runnable trimDrift=()->correctDrift();
    private void correctDrift(){
        long now=clock();
        if(!alive||!ready||!playing||transientLoss||player==null||room.isEmpty()||startDue>0||now-since>16000){
            speed(1f);return;
        }
        if(seekPending&&now-seekStarted>1800)seekPending=false;
        if(!writing&&!buffering&&!seekPending&&player.isPlaying()){
            int target=Math.max(0,anchor+(int)(now-since)+correctionOffset()),delta=target-position();
            if(target>=duration()-300||now-routeChangedAt<900&&routedBluetooth)speed(1f);
            else{
                float next=timing.speed(delta);
                boolean jump=song.online()||routedBluetooth||now<settleUntil
                    ?timing.jumpStreaming(delta,now,stretchSupported,routedBluetooth)
                    :timing.jump(delta,now,stretchSupported);
                if(jump)seek(target,true);
                else speed(next);
            }
        }
        main.removeCallbacks(trimDrift);
        main.postDelayed(trimDrift,rate!=1f||now-since<1500?240:650);
    }
    private final ArrayDeque<long[]> timeSamples=new ArrayDeque<>();
    // Both UI and screen-off playback use elapsed time, never the phone's wall clock.
    long roomAge(JSONObject response,long sent,long received){
        long work=response.optLong("processingMs",response.optLong("heldMs"));
        long trip=Math.max(0,received-sent-work);
        long server=response.optLong("serverTime");
        if(server<=0)return clock()-received+trip/2;
        long estimate=server-received+trip/2;
        // Same estimator as the web client. Ignore slow polls and smooth fast samples.
        timeSamples.removeIf(s->received-s[0]>45000||Math.abs(s[2]-estimate)>3000);
        timeSamples.add(new long[]{received,trip,estimate});
        if(timeSamples.size()>32)timeSamples.removeFirst();
        long best=trip;
        for(long[] s:timeSamples)best=Math.min(best,s[1]);
        long[] offsets=new long[timeSamples.size()];int count=0;
        for(long[] s:timeSamples)if(s[1]<=best+24)offsets[count++]=s[2];
        Arrays.sort(offsets,0,count);
        long middle=(offsets[count/2]+offsets[(count-1)/2])/2;
        return Math.max(0,clock()+middle-server);
    }
    private void scheduleTrim(){
        main.removeCallbacks(trimDrift);
        if(startDue>0){checkStart();return;}
        if(ready&&playing&&!room.isEmpty())main.postDelayed(trimDrift,160);
        else speed(1f);
    }
    private Bitmap artwork;
    private void loadArtwork(Music item){
        artwork=null;
        if(item.image.isEmpty())return;
        picture(this,item.image,b->{
            if(alive&&started&&song.id.equals(item.id)&&song.image.equals(item.image)){
                artwork=b;publish();
            }
        });
    }
    private static String label(String value,String fallback){
        String text=value.replaceAll("[\\p{Cntrl}\\u2028\\u2029]+"," ").trim();
        return text.isEmpty()?fallback:text;
    }
    private static boolean placeholder(String title){
        return title.isEmpty()||title.equalsIgnoreCase("Room track")||title.equalsIgnoreCase("Audio track")||
            title.equalsIgnoreCase("Unknown")||title.equalsIgnoreCase("Untitled")||title.equalsIgnoreCase("Device audio");
    }
    // Only update the description. A late metadata lookup must never start,
    // seek or switch the decoder, or overwrite the next song.
    void refreshMetadata(JSONObject row){
        if(!alive||!started||!song.online()||!song.id.equals(row.optString("id")))return;
        String image=row.optString("image");
        if(!song.extra()||!image.startsWith("https://c.saavncdn.com/")||image.length()>1024)image=song.image;
        mergeMetadata(new Music(song.id,row.optString("title"),row.optString("artist"),image,song.length/1000),true);
    }
    private void mergeMetadata(Music item,boolean lookup){
        if(!song.id.equals(item.id)||!song.online())return;
        String title=label(item.title,""),artist=label(item.artist,"");
        if(placeholder(title)||(!lookup&&!placeholder(song.title)))title=song.title;
        if(artist.isEmpty()||artist.equalsIgnoreCase("Unknown artist")||artist.equalsIgnoreCase("Duet FM")||
           (!lookup&&!song.artist.isEmpty()&&!song.artist.equalsIgnoreCase("Unknown artist")&&!song.artist.equalsIgnoreCase("Duet FM")))artist=song.artist;
        String image=item.image.startsWith("https://")?item.image:song.image;
        boolean coverChanged=!image.equals(song.image);
        if(!coverChanged&&title.equals(song.title)&&artist.equals(song.artist))return;
        song=new Music(song.id,title,artist,image,(song.length>0?song.length:item.length)/1000);
        if(coverChanged)loadArtwork(song);
        int idx=index();
        if(idx>=0){queue=new ArrayList<>(queue);queue.set(idx,song);}
        publish();
    }
    java.util.function.Supplier<AudioEngine> engineFactory=()->new Media3Engine(this);
    private AudioEngine player;
    private int btOffset;
    private boolean routedBluetooth;
    private long routeChangedAt,settleUntil;
    private int correctionOffset(){
        if(!ready||player==null||!playing||room.isEmpty())return 0;
        boolean routed=player.bluetooth();
        if(routed!=routedBluetooth){
            routedBluetooth=routed;routeChangedAt=clock();settleUntil=Math.max(settleUntil,clock()+6000);speed(1f);
        }
        return routed?(btOffset!=0?btOffset:player.routeDelayMs()):0;
    }
    int roomPositionMs(){return startDue>0?anchor:Math.max(0,position()-correctionOffset());}
    String outputLabel(){
        if(!ready||player==null)return "";
        String fmt=player.format();
        if(fmt.isEmpty()&&!song.online()&&!song.device())fmt="FLAC · 44.1 kHz";
        return (player.bluetooth()?"Bluetooth":"Device")+(fmt.isEmpty()?"":" · "+fmt);
    }
    private MediaSession session;
    private AudioFocusRequest focus;
    private AudioManager manager;
    private final AudioAttributes audio=new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
    private final BroadcastReceiver unplug=new BroadcastReceiver(){
        public void onReceive(Context c,Intent i){if(playing)command(song,position(),false);}
    };
    long clock(){return SystemClock.elapsedRealtime();}
    void toast(String msg){Toast.makeText(this,msg,Toast.LENGTH_SHORT).show();}
    @Override public void onCreate(){
        super.onCreate();
        roomAlerts=new RoomAlerts(this);
        chatAlerts=new ChatAlerts(this,null);
        listening=new ListeningLog(this);
        try{
            connectivity=getSystemService(android.net.ConnectivityManager.class);
            connectivity.registerDefaultNetworkCallback(network,main);
        }catch(Exception e){connectivity=null;}
        Music.loadFilms(this);
        library=originals(this);queue=library;song=library.get(0);
        manager=getSystemService(AudioManager.class);
        focus=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(audio)
            .setOnAudioFocusChangeListener(change->{
                if(!alive||!focusHeld)return;
                if(change==AudioManager.AUDIOFOCUS_LOSS_TRANSIENT&&playing){
                    speed(1f);transientLoss=true;cancelNext();refreshTimeout();
                    if(ready)player.pause();
                    publish();
                }else if(change==AudioManager.AUDIOFOCUS_GAIN&&transientLoss){
                    transientLoss=false;
                    refreshTimeout();
                    if(playing&&ready){
                        drive(room.isEmpty()?position():anchor+(int)(clock()-since));
                        publish();
                    }
                }else if(change==AudioManager.AUDIOFOCUS_LOSS){
                    transientLoss=false;
                    blockAutomaticRetry();apply(song,position(),false);
                }
            }).build();
        IntentFilter filter=new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if(Build.VERSION.SDK_INT>=33)registerReceiver(unplug,filter,Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(unplug,filter);
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel("music","Music playback",NotificationManager.IMPORTANCE_LOW));
        session=new MediaSession(this,"Duet FM");
        session.setCallback(new MediaSession.Callback(){
            @Override public void onPlay(){if(!playing)toggle();}
            @Override public void onPause(){if(playing)toggle();}
            @Override public void onSkipToNext(){skip(1);}
            @Override public void onSkipToPrevious(){skip(-1);}
            @Override public void onSeekTo(long p){if(canControl())command(song,(int)p,playing);}
            @Override public void onStop(){stopPlayback();}
        });
        session.setSessionActivity(home());
    }
    PendingIntent home(){return PendingIntent.getActivity(this,0,new Intent(this,Studio.class),PendingIntent.FLAG_IMMUTABLE);}
    Notification.Action action(String key,int icon){
        Intent i=new Intent(this,Playback.class).setAction(key);
        return new Notification.Action.Builder(icon,key,PendingIntent.getService(this,0,i,PendingIntent.FLAG_IMMUTABLE)).build();
    }
    private void updateSession(){
        if(!alive||!started)return;
        int status=!playing||transientLoss || (song.video()&&!videoAttached)?PlaybackState.STATE_PAUSED:startDue==0&&ready&&!buffering?PlaybackState.STATE_PLAYING:PlaybackState.STATE_BUFFERING;
        session.setPlaybackState(new PlaybackState.Builder().setState(status,position(),status==PlaybackState.STATE_PLAYING?rate:0)
            .setActions(PlaybackState.ACTION_PAUSE|PlaybackState.ACTION_PLAY|PlaybackState.ACTION_PLAY_PAUSE|
            PlaybackState.ACTION_SKIP_TO_NEXT|PlaybackState.ACTION_SKIP_TO_PREVIOUS|PlaybackState.ACTION_SEEK_TO|PlaybackState.ACTION_STOP).build());
    }
    void publish(){
        if(!alive)return;
        sample(true);
        if(observer!=null)observer.run();
        if(!started)return;
        updateSession();
        String title=label(song.title,"Room track"),artist=label(song.artist,"Duet FM");
        MediaMetadata.Builder info=new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_MEDIA_ID,song.id)
            .putString(MediaMetadata.METADATA_KEY_TITLE,title)
            .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE,title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST,artist)
            .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE,artist)
            .putLong(MediaMetadata.METADATA_KEY_DURATION,duration());
        if(artwork!=null)info.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART,artwork);
        session.setMetadata(info.build());
        Notification note=new Notification.Builder(this,"music").setSmallIcon(R.drawable.wave).setLargeIcon(artwork)
            .setContentTitle(title).setContentText(artist).setContentIntent(home()).setOngoing(playing)
            .setCategory(Notification.CATEGORY_TRANSPORT).setShowWhen(false)
            .setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(action("Previous",android.R.drawable.ic_media_previous))
            .addAction(action("Toggle",playing?android.R.drawable.ic_media_pause:android.R.drawable.ic_media_play))
            .addAction(action("Next",android.R.drawable.ic_media_next))
            .addAction(action("Stop",android.R.drawable.ic_menu_close_clear_cancel))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0,1,2)).build();
        startForeground(11,note);
    }
    @Override public int onStartCommand(Intent i,int flags,int id){
        String a=i==null?"":i.getAction();
        if("Toggle".equals(a))toggle();
        if("Previous".equals(a))skip(-1);
        if("Next".equals(a))skip(1);
        if("Stop".equals(a))stopPlayback();
        return START_NOT_STICKY;
    }
    void ensureService(){
        stopped=false;
        if(started)return;
        startForegroundService(new Intent(this,Playback.class));started=true;session.setActive(true);publish();
    }
    private boolean releaseControls,modernRoom;
    interface RoomPost { JSONObject send(JSONObject body)throws Exception; }
    static void departRoom(RoomPost post,String code,int rev,boolean modern,boolean release,boolean waiting){
        // Capture the room before the service clears its state. Older servers
        // keep control flags and outstanding readiness when a listener exits.
        if(!modern&&release)try{
            post.send(new JSONObject().put("action","social").put("op","controls").put("value",false).put("code",code));
        }catch(Exception ignored){}
        if(!modern&&waiting)try{
            post.send(new JSONObject().put("action","ready").put("revision",rev).put("code",code));
        }catch(Exception ignored){}
        try{
            JSONObject r=post.send(new JSONObject().put("action","social").put("op","leave").put("code",code));
            if(!modern&&r.optBoolean("needReady"))
                post.send(new JSONObject().put("action","ready").put("revision",r.getInt("revision")).put("code",code));
        }catch(Exception ignored){}
    }
    void stopPlayback(){
        if(!alive)return;
        sample(false);anchor=position();
        waitingForNetwork=false;playing=false;main.removeCallbacks(expireWaiting);
        if(!room.isEmpty()&&!identity.isEmpty()){
            final String code=room,key=identity;
            final int rev=revision;
            final boolean release=releaseControls,modern=modernRoom,waiting=startDue>clock()&&!prime;
            net.execute(()->departRoom(body->json(ENDPOINT,body,key),code,rev,modern,release,waiting));
        }
        history(false);stopped=true;nextPresence=0;until=0;main.removeCallbacks(sleep);
        started=false;transientLoss=false;
        main.removeCallbacks(trimDrift);
        if(loadTimeout!=null){main.removeCallbacks(loadTimeout);loadTimeout=null;}
        cancelNext();
        if(eq!=null){eq.release();eq=null;}
        discardPrepared();
        if(focusHeld){manager.abandonAudioFocusRequest(focus);focusHeld=false;}
        leave();
        session.setPlaybackState(new PlaybackState.Builder().setState(PlaybackState.STATE_STOPPED,anchor,0).build());
        session.setActive(false);session.setMetadata(null);
        stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
    }
    @Override public void onTaskRemoved(Intent intent){
        // Home and screen lock only detach Studio. Dismissing the task is an explicit exit.
        stopPlayback();
        super.onTaskRemoved(intent);
    }
    @Override public void onDestroy(){
        if(loadTimeout!=null)main.removeCallbacks(loadTimeout);
        if(connectivity!=null)try{connectivity.unregisterNetworkCallback(network);}catch(Exception ignored){}
        main.removeCallbacks(expireWaiting);
        clearStart();roomAlerts.reset();chatAlerts.reset();sample(false);history(false);chatKey=identity="";
        alive=false;resetRecovery();cancelNext();generation++;main.removeCallbacks(sleep);main.removeCallbacks(trimDrift);if(eq!=null)eq.release();unregisterReceiver(unplug);
        if(player!=null)player.release();
        manager.abandonAudioFocusRequest(focus);
        session.release();super.onDestroy();
    }
    int videoRevision,videoDuration;
    boolean videoAttached;
    void videoVisibility(boolean shown){
        if(shown==videoAttached)return;
        videoAttached=shown;
        if(started && alive)main.post(()->{if(alive&&started)publish();});
    }
    void videoTime(int revision,int ms,int length){
        if(!song.video()||revision!=videoRevision)return;
        if(length>0){ready=true;videoDuration=length;anchor=Math.max(0,ms);since=clock();}
    }
    int duration(){if(song.video())return videoDuration>0?videoDuration:song.length;return ready&&player.getDuration()>0?player.getDuration():song.length;}
    int position(){
        if(song.video())return Math.max(0,anchor+(playing?(int)(clock()-since):0));
        if(ready)return Math.max(0,player.getCurrentPosition());
        if(startDue>0)return anchor;
        return anchor+(playing&&!room.isEmpty()?(int)(clock()-since):0);
    }
    boolean canControl(){
        if(!room.isEmpty()&&hostOnly){toast("Only the host can change playback.");return false;}
        return true;
    }
    void toggle(){
        if(waitingForSource(song)){toast("Review the optional source in Duet FM.");return;}
        if(song.device()&&!deviceFiles.containsKey(song.id)){toast("Choose the matching audio file in Duet FM.");return;}
        if(canControl())command(song,roomPositionMs(),!playing);
    }
    int index(){for(int i=0;i<queue.size();i++)if(queue.get(i).id.equals(song.id))return i;return -1;}
    Music next(int move){
        int n=index();
        if(queue.size()<2 || n<0)return song;
        return queue.get((n+move+queue.size())%queue.size());
    }
    void skip(int move){
        if(!canControl()||queue.size()<2&&move>0)return;
        command(next(move),0,true);
    }
    void command(Music t,int p,boolean play){
        blockedRevision=-1;
        ensureService();
        boolean prepare=together&&play&&!room.isEmpty()&&(!playing||!song.id.equals(t.id)||p==0);
        planStart(prepare?10000:0,prepare,false);
        apply(t,p,play);
        if(!room.isEmpty()&&!hostOnly)write();
    }
    void select(Music t,List<Music> list){
        queue=new ArrayList<>(list);shuffle=false;
        command(t,0,true);
    }
    void shuffle(){
        shuffle=!shuffle;
        if(shuffle){beforeShuffle=queue;queue=new ArrayList<>(queue);Collections.shuffle(queue);}
        else if(beforeShuffle!=null)queue=beforeShuffle;
        publish();
    }
    List<Music> beforeShuffle;
    private android.net.ConnectivityManager connectivity;
    private boolean networkDown,waitingForNetwork;

    private final android.net.ConnectivityManager.NetworkCallback network=new android.net.ConnectivityManager.NetworkCallback(){
        @Override public void onLost(android.net.Network n){networkState(false);}
        @Override public void onCapabilitiesChanged(android.net.Network n,android.net.NetworkCapabilities caps){
            if(caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED))networkState(true);
        }
    };
    void networkState(boolean available){
        if(!alive)return;
        if(!available){networkDown=true;return;}
        if(!networkDown&&!waitingForNetwork)return;
        networkDown=false;timeSamples.clear();
        if(!room.isEmpty()){
            if(waitingForNetwork)resetRecovery();
            if(!writing)watchNow();
            return;
        }
        if(waitingForNetwork&&playing&&!waitingForSource(song)){
            int resume=anchor;
            waitingForNetwork=false;resetRecovery();
            apply(song,resume,true);
        }
    }
    private final Runnable expireWaiting=()->{
        if(!alive||!waitingForNetwork)return;
        waitingForNetwork=false;playing=false;blockAutomaticRetry();publish();
        toast("Connection lost. Tap Play to retry.");
    };
    boolean disconnected(){
        if(networkDown)return true;
        try{return connectivity!=null&&connectivity.getActiveNetwork()==null;}
        catch(Exception e){return false;}
    }
    // While an alternate is prepared the old selection still owns the room clock.
    // The decoder stays silent until the server accepts its ID for the whole room.
    private AudioEngine proposed;
    private final LinkedHashSet<String> rejected=new LinkedHashSet<>();
    private final Set<String> sharedFailures=new HashSet<>();
    private String sharedTrack="";
    private void readFailures(JSONObject state,String id){
        sharedFailures.clear();sharedTrack=id;
        JSONArray ids=state.optJSONArray("failedTracks");
        if(ids!=null)for(int i=0;i<Math.min(ids.length(),Recording.Plan.MAX);i++){
            String failed=ids.optString(i);
            if(!failed.isEmpty()&&!failed.equals(id))sharedFailures.add(failed);
        }
    }
    private String recoveryRoom="";
    private Music recoverySong;
    private long rejectedAt;
    private List<Music> hints=Collections.emptyList();
    private void rememberFailure(){
        if(!room.equals(recoveryRoom)||recoverySong==null||!Recording.equivalent(song,recoverySong)||
            clock()-rejectedAt>60000)rejected.clear();
        recoverySong=song;recoveryRoom=room;rejectedAt=clock();
        if(song.id.equals(sharedTrack))rejected.addAll(sharedFailures);
        rejected.add(song.id);
    }
    private void discardPrepared(){
        proposed=null;
        if(player!=null){player.release();player=null;}
        ready=false;
        resetRecovery();
    }
    private void unavailableInRoom(String message){
        clearStart();blockAutomaticRetry();playing=false;
        discardPrepared();
        if(focusHeld){manager.abandonAudioFocusRequest(focus);focusHeld=false;}
        toast(message);publish();
    }
    private void propose(AudioEngine prepared){
        if(!alive||prepared!=player||backup==null||room.isEmpty())return;
        if(hostOnly){unavailableInRoom("Ask the host to choose another recording.");return;}
        if(!playing)return;
        if(proposed!=null)return;
        if(writing||prime){
            main.postDelayed(()->propose(prepared),150);return;
        }
        int pos=startDue>0?anchor:Math.max(0,anchor+(int)(clock()-since));
        if(pos>=backup.length-1500){unavailableInRoom("This recording has already ended.");return;}
        // The compact queue and the selected ID change in one revision-checked write.
        List<Music> replacement=Recording.replace(queue,song,backup);
        if(replacement.stream().noneMatch(item->item.id.equals(backup.id))){
            unavailableInRoom("The queue changed. Select the song again.");return;
        }
        try{
            JSONObject body=snapshot("set").put("track",backup.key()).put("playing",true).put("fallback",true)
                .put("prepare",true).put("position",pos/1000d).put("queue",roomRows(replacement,false));
            proposed=prepared;
            writing=true;
            request(++generation,ENDPOINT,body,false);
        }catch(JSONException e){unavailableInRoom("Couldn't update the shared recording.");}
    }
    private JSONArray roomRows(List<Music> items,boolean restoring)throws JSONException{
        JSONArray rows=new JSONArray();
        for(Music t:items){
            if(rows.length()==2200)break;
            if(items.size()>50&&Music.films.containsKey(t.id)){rows.put(new JSONObject().put("id",t.key()));continue;}
            rows.put(new JSONObject().put("id",t.key()).put("title",t.device()&&!restoring?"Device audio":t.title)
                .put("artist",t.artist).put("duration",t.length/1000));
        }
        return rows;
    }
    // A local end callback is not authority to advance the room ahead of its clock.
    private void finishRoom(AudioEngine source){
        if(!alive||source!=player||source.isPlaying()||!playing||room.isEmpty()||hostOnly||startDue>0)return;
        int left=song.length-anchor-(int)(clock()-since);
        if(writing||left>70){
            main.postDelayed(()->finishRoom(source),Math.min(900,Math.max(100,left)));
            return;
        }
        advance();
    }
    private Recording.Plan recovery;
    private Music backup;
    private int backupCount;
    private void resetRecovery(){
        if(recovery!=null)recovery.cancelled=true;
        recovery=null;backup=null;backupCount=0;attempt=0;
    }
    private void checkRecoverySources(){
        if(recovery==null)return;
        if(recovery.allowExtra&&!extraEnabled||recovery.allowLab&&!labEnabled(this)){
            // A preference change invalidates outstanding searches. A prepared
            // source can continue if both it and the selected track remain enabled.
            recovery.cancelled=true;
            if(backup!=null&&!waitingForSource(backup)&&!waitingForSource(song))return;
            cancelNext();
            if(player!=null)player.release();
            player=null;ready=false;playing=false;resetRecovery();publish();
        }
    }
    Recording.Plan plan(Music original){
        List<Music> available=new ArrayList<>(hints);
        available.addAll(queue);
        Recording.Plan plan=new Recording.Plan(original,available,extraEnabled,labEnabled(this));
        if(!room.isEmpty())plan.exclude(rejected);
        return plan;
    }
    Music nextBackup(Recording.Plan plan){return plan.next();}
    private void useAlternate(AudioEngine m,Runnable fail){
        Recording.Plan search=recovery;
        backup=null;
        LabSource.audio.execute(()->{
            Music found=null;
            try{found=nextBackup(search);}catch(Exception|LinkageError ignored){}
            Music candidate=found;
            main.post(()->{
                if(!alive||m!=player||search!=recovery)return;
                if(candidate==null||search.cancelled||waitingForSource(song)||waitingForSource(candidate)){
                    backupCount=Recording.Plan.MAX;fail.run();return;
                }
                backup=candidate;
                attachSource(m,candidate,fail);
            });
        });
    }
    String resolveLab(String id,boolean firstRoute)throws Exception{return LabSource.resolve(id,firstRoute);}
    static String originalAsset(Music t){return "audio/"+t.id+".flac";}
    private void attachSource(AudioEngine m,Music t,Runnable fail){
        try{
            if(recovery!=null&&m==player&&backup==null){useAlternate(m,fail);return;}
            if(t.lab()){
                final boolean firstRoute=m==upNext||recovery!=null||attempt==0;
                m.preferIpv4=firstRoute;
                LabSource.audio.execute(()->{
                    if(!labEnabled(this))return;
                    try{
                        String url=resolveLab(t.id,firstRoute);
                        main.post(()->{
                            if(!alive||m!=player&&m!=upNext||!labEnabled(this))return;
                            try{m.setDataSource(url);m.prepareAsync();}catch(Exception e){fail.run();}
                        });
                    }catch(Exception|LinkageError error){
                        main.post(()->{if(alive&&(m==player||m==upNext))fail.run();});
                    }
                });
                return;
            }
            if(t.extra()){
                int retry=m==upNext||recovery!=null?0:attempt;
                final String known=retry==2?null:candidate(t,retry);
                if(known==null){
                    final String preference=Music.retryQuality(quality,retry);
                    net.execute(()->{
                        try{
                            String url=t.extraStream(preference);
                            main.post(()->{
                                if(!alive||!extraEnabled||m!=player&&m!=upNext)return;
                                try{m.setDataSource(url);m.prepareAsync();}catch(Exception e){fail.run();}
                            });
                        }catch(Exception e){main.post(()->{if(alive&&(m==player||m==upNext))fail.run();});}
                    });
                    return;
                }
                m.setDataSource(known);
            }else if(t.device())m.setDataSource(deviceFiles.get(t.id).toString());
            else if(t.online())m.setDataSource(t.stream());
            else m.setDataSource("asset:///"+originalAsset(t));
            m.prepareAsync();
        }catch(Exception e){fail.run();}
    }
    private int autoSkips;
    private Runnable loadTimeout;
    // Paused time and focus loss do not count as stalled playback. A decoder
    // need not emit another buffering event when playback resumes.
    private void refreshTimeout(){
        if(loadTimeout!=null){main.removeCallbacks(loadTimeout);loadTimeout=null;}
        AudioEngine current=player;
        if(!alive||current==null||!playing||transientLoss||!song.online()||proposed!=null||
            ready&&!buffering)return;
        loadTimeout=()->{
            if(!alive||current!=player||!playing||transientLoss||proposed!=null||ready&&!buffering)return;
            if(writing||prime){main.postDelayed(loadTimeout,500);return;}
            failed(current,ready);
        };
        main.postDelayed(loadTimeout,ready||recovery!=null?15000:12000);
    }
    void failed(AudioEngine m){failed(m,false);}
    void failed(AudioEngine m,boolean mediaLoad){
        if(m!=player)return;
        cancelNext();
        int resume=position();
        if(!room.isEmpty()&&playing)resume=startDue>0?anchor:Math.max(0,anchor+(int)(clock()-since));
        if(eq!=null){eq.release();eq=null;}
        if(playing&&song.online()&&!waitingForSource(song)&&disconnected()){
            networkDown=true;waitingForNetwork=true;ready=false;m.release();player=null;
            anchor=resume;since=clock();
            if(focusHeld){manager.abandonAudioFocusRequest(focus);focusHeld=false;}
            main.removeCallbacks(expireWaiting);main.postDelayed(expireWaiting,120000);
            toast("Waiting for internet…");publish();return;
        }
        // A failed catalogue lookup has no stream to retry at a lower bitrate.
        if(playing&&song.online()&&recovery==null&&!waitingForSource(song)&&
           (mediaLoad||!song.lab()&&!song.extra())&&attempt<(song.extra()?2:1)){
            attempt++;
            ready=false;m.release();player=null;
            apply(song,resume,true);
            return;
        }
        if(playing&&!waitingForSource(song)&&backupCount<Recording.Plan.MAX&&
           resume<song.length-1500&&Recording.usable(song)){
            if(!room.isEmpty()&&hostOnly){unavailableInRoom("Ask the host to choose another recording.");return;}
            if(recovery==null){
                if(!room.isEmpty()){
                    rememberFailure();
                    if(rejected.size()>Recording.Plan.MAX){unavailableInRoom("No shared recording available. Try another song.");return;}
                }
                recovery=plan(song);
                toast("Trying another source for this song…");
            }
            proposed=null;backupCount++;backup=null;ready=false;m.release();player=null;
            apply(song,resume,true);return;
        }
        if(playing&&resume<1000&&room.isEmpty()&&!repeat&&index()>=0&&index()<queue.size()-1&&Music.films.containsKey(song.id)&&!waitingForSource(song)&&autoSkips<Math.min(3,queue.size()-1)){
            autoSkips++;
            ready=false;m.release();player=null;
            toast("Track unavailable. Skipping to the next song.");
            command(next(1),0,true);return;
        }
        if(focusHeld){manager.abandonAudioFocusRequest(focus);focusHeld=false;}
        blockAutomaticRetry();
        ready=false;playing=false;m.release();player=null;anchor=resume;since=clock();
        toast("Could not play this track. Try another result.");publish();
    }
    private AudioEngine upNext;
    private Music nextSong;
    private boolean preparedNext;
    private void cancelNext(){
        main.removeCallbacks(transitionCheck);
        if(upNext==null)return;
        if(player!=null&&ready)try{
            player.setVolume(outputVolume());
        }catch(IllegalStateException ignored){}
        upNext.release();upNext=null;nextSong=null;preparedNext=false;
    }
    private final Runnable transitionCheck=new Runnable(){
        public void run(){
            if(!alive||!playing||!ready||!room.isEmpty()||player==null||repeat||fadeSeconds<0||queue.size()<2||transientLoss){
                cancelNext();return;
            }
            if(index()==queue.size()-1){cancelNext();return;}
            int left=duration()-position();
            if(left>12000){main.postDelayed(this,Math.min(left-12000,4000));return;}
            Music t=next(1);
            if(waitingForSource(t)||t.device()&&!deviceFiles.containsKey(t.id))return;
            if(upNext==null){
                nextSong=t;
                AudioEngine n=upNext=engineFactory.get();
                n.failed=m->{if(upNext==m)cancelNext();};
                n.prepared=m->{
                    if(m!=upNext||!alive)return;
                    preparedNext=true;
                    m.setVolume(outputVolume());
                    if(fadeSeconds>0)run();
                };
                attachSource(n,t,()->{if(upNext==n)cancelNext();});
                return;
            }
            if(!preparedNext||fadeSeconds==0)return;
            int span=fadeSeconds*1000;
            if(left>span){main.postDelayed(this,left-span);return;}
            try{
                float a=Math.max(0,Math.min(1f,(float)left/span));
                player.setVolume(outputVolume()*a);
                upNext.setVolume(outputVolume()*(1-a));
                if(!upNext.isPlaying()&&player.isPlaying())upNext.start();
                if(left>0)main.postDelayed(this,60);
            }catch(IllegalStateException unavailable){cancelNext();}
        }
    };
    private void planTransition(){
        main.removeCallbacks(transitionCheck);
        if(fadeSeconds>=0&&playing&&ready&&room.isEmpty()&&!repeat)main.post(transitionCheck);
    }
    void apply(Music t,int p,boolean play){
        if(!play||room.isEmpty())clearStart();
        sample(false);
        if(waitingForNetwork){
            if(play&&song.id.equals(t.id)&&networkDown&&!waitingForSource(t))return;
            waitingForNetwork=false;main.removeCallbacks(expireWaiting);
            if(!play&&song.id.equals(t.id)&&player==null){
                anchor=p;playing=false;ready=false;publish();return;
            }
        }
        if(proposed!=null){
            if(proposed==player&&backup!=null&&t.id.equals(backup.id)&&!room.isEmpty()&&!waitingForSource(t)){
                // Older servers don't return failedTracks. Never propose the
                // same replacement twice in the current local recovery chain.
                rejected.add(t.id);
                proposed=null;resetRecovery();retryId=t.id;song=t;ready=true;autoSkips=0;
                loadArtwork(t);
                adjust();
            }else discardPrepared();
        }
        if(backup!=null&&!room.isEmpty()&&(!play||ready))discardPrepared();
        if(!retryId.equals(t.id)||!playing&&play&&player==null){resetRecovery();retryId=t.id;}
        boolean promote=upNext!=null&&preparedNext&&play&&room.isEmpty()&&t.id.equals(nextSong.id)&&p==0;
        AudioEngine prepared=promote?upNext:null;
        if(promote){
            upNext=null;nextSong=null;preparedNext=false;
        }
        cancelNext();
        if(!play)transientLoss=false;
        boolean changed=!song.id.equals(t.id)||(!t.video() && player==null);
        boolean toggled=playing!=play;
        playing=play;anchor=Math.max(0,p);since=clock();
        if(waitingForSource(t)||(t.device()&&!deviceFiles.containsKey(t.id))){
            resetRecovery();
            if(eq!=null){eq.release();eq=null;}
            if(player!=null){player.release();player=null;}
            if(focusHeld){manager.abandonAudioFocusRequest(focus);focusHeld=false;}
            ready=false;playing=false;artwork=null;
            song=t;
            if(index()<0)queue=Collections.singletonList(t);
            publish();
            return;
        }
        if(changed){
            timing.reset();buffering=false;seekPending=false;rate=1f;stretchSupported=true;
            if(eq!=null){eq.release();eq=null;}
            if(player!=null)player.release();
            ready=false;song=t;artwork=null;
            if(index()<0){queue=t.online()?Collections.singletonList(t):library;shuffle=false;}
            loadArtwork(t);
            AudioEngine m=player=promote?prepared:engineFactory.get();
            m.prepared=mp->{
                if(!alive||mp!=player)return;
                // Even a correct catalogue entry can resolve to a clip or a different edit.
                if(backup!=null&&mp.getDuration()>0&&Math.abs((long)mp.getDuration()-song.length)>2500){
                    failed(mp);return;
                }
                if(backup!=null&&!room.isEmpty()){
                    if(!playing){discardPrepared();publish();return;}
                    propose(mp);return;
                }
                autoSkips=0;int target=position();
                if(playing&&song.online()&&!room.isEmpty()&&startDue==0&&target>1000){
                    // A slow source opened after the start. Seek once into buffered time.
                    int lead=Math.min(650,Math.max(0,mp.getDuration()-target-100));
                    target+=lead;
                    anchor=target;
                    planStart(lead,false,false);
                }
                ready=true;refreshTimeout();adjust();drive(target);publish();
            };
            m.failed=mp->{if(alive)failed(mp,true);};
            m.sessionChanged=mp->{if(alive&&mp==player&&ready)adjust();};
            m.seekComplete=mp->{
                if(alive&&mp==player){seekPending=false;updateSession();scheduleTrim();}
            };
            m.buffering=(mp,waiting)->{
                if(!alive||mp!=player)return;
                if(buffering==waiting)return;
                buffering=waiting;
                if(ready)refreshTimeout();
                if(waiting)speed(1f);
                else scheduleTrim();
                updateSession();
            };
            m.completed=mp->{
                if(mp!=player||!alive||!playing)return;
                if(room.isEmpty()&&repeat)command(song,0,true);
                else if(!room.isEmpty()&&!song.online()&&!song.device())watchNow();
                else if(!room.isEmpty())finishRoom(mp);
                else if(queue.size()==1||index()==queue.size()-1)command(song,0,false);
                else skip(1);
            };
            if(promote){
                ready=true;
                adjust();
                drive(Math.max(anchor,m.getCurrentPosition()));
            }else{
                attachSource(m,t,()->failed(m));
            }
        }else if(ready)drive(anchor);
        if(changed||toggled)refreshTimeout();
        publish();
    }
    void drive(int target){
        if(playing&&!focusHeld){
            focusHeld=manager.requestAudioFocus(focus)==AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            if(!focusHeld){blockAutomaticRetry();playing=false;toast("Audio is in use. Tap play to retry.");}
        }
        speed(1f);
        if(!playing){
            transientLoss=false;
            player.pause();
            if(focusHeld){manager.abandonAudioFocusRequest(focus);focusHeld=false;}
        }
        if(playing&&startDue>0){
            player.pause();
            if(!seekPending&&Math.abs(position()-anchor)>25)seek(anchor,false);
            checkStart();return;
        }
        if(playing&&target>0)target=Math.max(0,target+correctionOffset());
        if(Math.abs(position()-target)>(room.isEmpty()?40:25))seek(target,false);
        if(playing&&!transientLoss&&!player.isPlaying()){player.start();speed(1f);}
        planTransition();
        scheduleTrim();
    }

    int revision;
    private int generation,changes;
    String identity="";
    boolean hostOnly,foreground;
    long until;
    int bass;
    float volume=1f;
    android.media.audiofx.Equalizer eq;
    static int gain(String tone,int bass,int hz){
        int db=hz<200?bass:0;
        if("Clear".equals(tone))db+=hz>=1500&&hz<=4000?2:hz>=160&&hz<=400?-1:0;
        if("Vocal".equals(tone))db+=hz>=500&&hz<=4000?3:-1;
        if("Bright".equals(tone))db+=hz>3000?3:0;
        if("Warm".equals(tone))db+=hz<200?2:hz>4000?-2:0;
        return db;
    }
    static float headroom(String tone,int bass){
        int peak=Math.max(0,Math.max(gain(tone,bass,80),Math.max(gain(tone,bass,1500),gain(tone,bass,8000))));
        return (float)Math.pow(10,-peak/20.0);
    }
    float outputVolume(){return volume*(eq==null?1f:headroom(tone,bass));}
    void adjust(){
        if(player==null||!ready)return;
        try{
            if(eq!=null){eq.release();eq=null;}
            if((bass>0||!tone.equals("Flat"))&&player.getAudioSessionId()>0){
                eq=new android.media.audiofx.Equalizer(0,player.getAudioSessionId());
                short[] range=eq.getBandLevelRange();
                for(short i=0;i<eq.getNumberOfBands();i++){
                    int hz=eq.getCenterFreq(i)/1000;
                    int gain=gain(tone,bass,hz);
                    eq.setBandLevel(i,(short)Math.max(range[0],Math.min(range[1],gain*100)));
                }
                eq.setEnabled(true);
            }
        }catch(Exception unsupported){
            if(eq!=null){try{eq.release();}catch(Exception ignored){}eq=null;}
            toast("Equalizer unavailable on this device.");
        }
        player.setVolume(outputVolume());
    }
    final Runnable sleep=new Runnable(){
        public void run(){
            if(!alive||until<=0)return;
            long remaining=until-System.currentTimeMillis();
            if(remaining>0){main.postDelayed(this,Math.min(remaining,10000));return;}
            until=0;stopPlayback();
        }
    };
    void attach(boolean visible){
        foreground=visible;
        if(!writing && visible)generation++;
        if(!visible && !room.isEmpty())watchNow();
    }
    void fromStudio(JSONObject d)throws Exception{
        boolean device=d.optBoolean("local");
        JSONArray rows=d.getJSONArray("queue");
        List<Music> list=new ArrayList<>();
        Music selected=null;
        for(int i=0;i<rows.length()&&i<2200;i++){
            JSONObject row=rows.getJSONObject(i);
            String id=row.optString("id");
            Music item=device&&deviceFiles.containsKey(id)?new Music(id,row.optString("title"),"On this device","art/4.webp",row.optInt("duration")):Music.fromRow(row,library);
            if(item==null)continue;
            if(id.equals(d.optString("id"))&&item.extra()&&d.optBoolean("extra")){
                String image=d.optString("cover");
                if(image.startsWith("https://c.saavncdn.com/")&&image.length()<1024)
                    item=new Music(id,item.title,item.artist,image,item.length/1000);
            }
            list.add(item);
            if(item.id.equals(d.optString("id")))selected=item;
        }
        if(selected==null)throw new IllegalArgumentException("Track unavailable");
        String code=d.optString("room");
        if(!code.isEmpty()&&!code.matches("[A-Z2-9]{6}"))return;
        String key=d.optString("key");
        if(!key.matches("[a-f0-9]{32}"))return;
        int incoming=d.optInt("revision");
        boolean sameRoom=!room.isEmpty()&&room.equals(code);
        if(sameRoom&&(incoming<revision||writing&&incoming==revision))return;
        boolean newRevision=!sameRoom||revision!=incoming;
        generation++;writing=false;
        hints=new ArrayList<>();
        JSONArray alternates=d.optJSONArray("alternates");
        if(alternates!=null)for(int i=0;i<Math.min(8,alternates.length());i++){
            JSONObject alt=alternates.optJSONObject(i);
            Music m=alt==null?null:Music.fromRow(alt,library);
            if(m!=null&&m.online())hints.add(m);
        }
        extraEnabled=d.optBoolean("extra",false);
        checkRecoverySources();
        if(!room.equals(code)&&recovery!=null)discardPrepared();
        if(!room.equals(code)){clearStart();ackRevision=-1;speed(1f);timeSamples.clear();timing.reset();blockedRevision=-1;roomAlerts.reset();chatAlerts.reset();socialVersion=0;nextPresence=0;}
        chatKey=!code.isEmpty()&&d.optString("chatKey").matches("[a-zA-Z0-9_-]{43}")?d.optString("chatKey"):"";
        identity=code.isEmpty()?"":key;room=code;revision=d.optInt("revision");repeat=d.optBoolean("repeat")&&room.isEmpty();
        readFailures(d,selected.id);
        hostOnly=d.optBoolean("hostOnly");
        releaseControls=d.optBoolean("host")&&d.optBoolean("controls");
        modernRoom=d.optInt("roomProtocol")>=2;
        queue=list;
        readStreams(d);
        int transition=d.optInt("fade",-1);
        if(transition!=0&&transition!=2&&transition!=4)transition=-1;
        if(fadeSeconds!=transition||!room.isEmpty()||repeat||nextSong!=null&&!next(1).id.equals(nextSong.id))cancelNext();
        fadeSeconds=transition;
        String requested=d.optString("streamQuality","High");
        if(!quality.equals(requested)){quality=requested;cancelNext();}
        boolean run=d.optBoolean("play");
        if(d.optBoolean("manual")||selected.extra()&&!extraEnabled||!song.id.equals(selected.id))blockedRevision=-1;
        if(run&&blocked()){
            if(!foreground)watchNow();
            return;
        }
        if(run||!room.isEmpty())ensureService();
        long end=d.optLong("until");
        if(end!=until){until=end;main.removeCallbacks(sleep);if(until>0)main.post(sleep);}
        float vol=(float)Math.max(0,Math.min(1,d.optDouble("volume",1)));
        int boost=Math.max(0,Math.min(6,d.optInt("bass")));
        String preset=d.optString("tone","Flat");
        boolean adjust=boost!=bass||!tone.equals(preset);
        boolean changedVolume=volume!=vol;
        tone=preset;
        volume=vol;bass=boost;
        btOffset=Math.max(-250,Math.min(400,d.optInt("btOffset",btOffset)));
        int target=Math.max(0,(int)(d.optDouble("position")*1000));
        together=!room.isEmpty()&&d.optBoolean("together");
        long transit=d.has("sentAt")?Math.min(800,Math.max(0,System.currentTimeMillis()-d.optLong("sentAt"))):0;
        boolean priming=d.optBoolean("prime")&&run;
        boolean held=startDue>0;
        long delay=priming?10000:Math.max(0,d.optLong("waitMs")-transit);
        boolean sameSong=song.id.equals(selected.id);
        if(sameSong)mergeMetadata(selected,false);
        boolean runningHost=!sameRoom&&sameSong&&ready&&playing&&run&&d.optBoolean("host");
        if(run&&!room.isEmpty()&&!d.optBoolean("manual")&&delay==0)
            target+=(int)Math.max(0,transit-d.optLong("waitMs"));
        // Late arrivals buffer ahead and enter the moving timeline once.
        if(runningHost)settleUntil=Math.max(settleUntil,clock()+6000);
        if(!sameRoom&&!runningHost&&run&&selected.online()&&!room.isEmpty()&&delay==0&&target>500){
            delay=700;target+=700;
        }
        if(!sameRoom||newRevision||d.optBoolean("manual")||delay>0||held)
            planStart(run?delay:0,priming,!priming&&d.optBoolean("needReady"));
        int gap=Math.abs(roomPositionMs()-target);
        boolean intentional=d.optBoolean("manual")||!sameRoom||!run||!playing;
        boolean seekNeeded=room.isEmpty()?d.optBoolean("manual")&&gap>40:
            (intentional?gap>40:newRevision&&gap>=RoomTiming.SEEK_GAP);
        if(waitingForSource(selected)||!sameSong||playing!=run||held||startDue>0||
            (seekNeeded&&!runningHost)||(!ready&&player==null))
            apply(selected,target,run);
        else if(!room.isEmpty())reanchor(target);
        if(sameSong&&index()>=0)queue.set(index(),song);
        if(adjust)adjust();
        else if(changedVolume&&ready){player.setVolume(outputVolume());}
        if(upNext==null)planTransition();
        if(!foreground)watchNow();
    }
    // A periodic clock update does not rebuild the queue or restart a decoder.
    void align(JSONObject d){
        if(!foreground||startDue>0||room.isEmpty()||!room.equals(d.optString("room"))||writing||
           revision!=d.optInt("revision")||!song.id.equals(d.optString("id"))||!playing||blocked())return;
        int pos=d.optInt("ms",-1);
        if(pos<0||pos>86400000)return;
        reanchor(pos+(int)Math.min(800,Math.max(0,System.currentTimeMillis()-d.optLong("sentAt"))));
    }
    private void reanchor(int target){
        anchor=target;since=clock();
        if(advancing()&&Math.abs(target-roomPositionMs())>=RoomTiming.SEEK_GAP)correctDrift();
        else scheduleTrim();
    }
    void advance(){
        if(room.isEmpty()||writing||hostOnly)return;
        writing=true;
        if(index()>=0&&index()==queue.size()-1){
            JSONObject end=snapshot("set");
            try{end.put("playing",false).put("position",0).put("prepare",false);}catch(JSONException impossible){throw new IllegalStateException(impossible);}
            request(++generation,ENDPOINT,end,false);
        }else request(++generation,ENDPOINT,snapshot("advance"),false);
    }
    private static final String ENDPOINT=SITE+"/api/rooms";
    private JSONObject snapshot(String action){
        JSONObject data=new JSONObject();
        try{data.put("action",action).put("code",room).put("track",song.key()).put("position",roomPositionMs()/1000d)
            .put("playing",playing).put("revision",revision).put("prepare",prime);
            if(!action.equals("set")&&!action.equals("advance"))data.put("queue",roomRows(queue,"restore".equals(action)));
        }
        catch(JSONException impossible){throw new IllegalStateException(impossible);}
        return data;
    }
    JSONArray members(JSONObject data){
        if(room.equals(data.optString("code")))together=data.optBoolean("together",together);
        if(room.equals(data.optString("code")))socialVersion=Math.max(socialVersion,data.optInt("version"));
        return roomAlerts.observe(data,!foreground);
    }
    int observeChat(JSONObject data){
        return chatAlerts.observe(data,!chatKey.isEmpty()&&data.optInt("privateChat")==1);
    }
    JSONObject roomEvents(JSONObject data)throws JSONException{
        if(room.isEmpty()||!room.equals(data.optString("code")))return null;
        JSONArray names=members(data);
        int fresh=observeChat(data);
        return new JSONObject().put("names",names).put("unread",chatAlerts.unread()).put("fresh",fresh);
    }
    void leave(){
        if(recovery!=null&&!room.isEmpty())discardPrepared();
        rejected.clear();sharedFailures.clear();clearStart();releaseControls=modernRoom=together=false;ackRevision=-1;roomAlerts.reset();chatAlerts.reset();socialVersion=0;
        timeSamples.clear();
        blockedRevision=-1;generation++;room=identity=chatKey="";hostOnly=false;offline=false;busy=false;revision=0;writing=false;publish();
    }
    void enter(String code){
        if(busy||!room.isEmpty())return;
        busy=true;ensureService();publish();
        int token=++generation;
        request(token,code.isEmpty()?ENDPOINT:ENDPOINT+"?code="+code,code.isEmpty()?snapshot("create"):null,true);
    }
    void watchNow(){
        if(!writing&&!room.isEmpty())request(++generation,ENDPOINT+"?code="+room,null,false);
    }
    private void watch(int token,int delay){
        main.postDelayed(()->{
            if(!foreground&&token==generation&&alive&&!room.isEmpty()&&!writing)
                request(token,ENDPOINT+"?code="+room+"&since="+revision+"&version="+socialVersion,null,false);
        },delay);
    }
    boolean writing;
    void write(){
        changes++;
        if(writing)return;
        writing=true;
        request(++generation,ENDPOINT,snapshot("set"),false);
    }
    long nextPresence;
    private void keepPresent(){
        if(foreground||room.isEmpty()||identity.isEmpty()||clock()<nextPresence)return;
        nextPresence=clock()+12000;
        final String code=room,key=identity;
        net.execute(()->{
            try{
                json(ENDPOINT,new JSONObject().put("code",code).put("action","social").put("op","heartbeat"),key);
            }catch(Exception ignored){} // The playback poll handles connectivity and permissions.
        });
    }
    JSONObject exchange(String url,JSONObject body,String key)throws Exception{return json(url,body,key);}
    private void request(int token,String url,JSONObject body,boolean entering){
        if(body==null&&!entering)keepPresent();
        final int serial=changes;
        final String requestKey=identity;
        final Music current=song;
        net.execute(()->{
            try{
                long sent=clock();
                JSONObject r=exchange(url,body,requestKey);
                long received=clock();
                String key=r.getString("track");
                List<Music> upcoming=new ArrayList<>();
                JSONArray rows=r.optJSONArray("queue");
                if(rows!=null)for(int i=0;i<rows.length();i++){
                    Music t=Music.fromRow(rows.getJSONObject(i),library);
                    if(t!=null)upcoming.add(t);
                }
                Music found=null;
                if(key.equals(current.id))found=current;
                else if(key.matches("[0-5]"))found=library.get(Integer.parseInt(key));
                else if(key.matches("au:[a-zA-Z0-9]{3,16}")){
                    // Room entries already have enough metadata to start immediately.
                    for(Music t:upcoming)if(t.id.equals(key)){found=t;break;}
                    if(found==null)found=Music.remote(json(API+key.substring(3)+"?app_name=DuetFM",null).getJSONObject("data"));
                }
                else if(key.matches("js:[a-zA-Z0-9_-]{8}|wm:(gauhar|meeker)|jm:[0-9]{1,12}|local:[a-f0-9]{64}")){
                    for(Music t:upcoming)if(t.id.equals(key)){found=t;break;}
                    if(found==null)found=Music.fromRow(new JSONObject().put("id",key),library);
                }
                final Music resolved=found;
                main.post(()->{
                    if(token!=generation||!alive)return;
                    busy=false;offline=false;writing=false;
                    if(resolved==null){
                        leave();apply(song,position(),false);
                        toast("This track is unavailable. Choose another song in the room.");return;
                    }
                    boolean newRevision=revision!=r.optInt("revision");
                    readFailures(r,resolved.id);
                    if(proposed!=null&&r.optBoolean("conflict")&&!newRevision){
                        unavailableInRoom("No shared recording available. Try another song.");
                        watch(token,0);return;
                    }
                    room=r.optString("code");
                    if(!foreground){socialVersion=r.optInt("version");roomAlerts.observe(r,true);observeChat(r);}
                    revision=r.optInt("revision");repeat=false;
                    hostOnly=r.optBoolean("controls")&&!r.optBoolean("isHost");
                    releaseControls=r.optBoolean("controls")&&r.optBoolean("isHost");
                    modernRoom=r.optInt("roomProtocol")>=2;
                    // Never replay a stale notification command over another listener's edit.
                    if(!hostOnly&&serial!=changes&&!r.optBoolean("conflict")){write();return;}
                    if(!upcoming.isEmpty()){
                        Map<String,Music> known=new HashMap<>();for(Music old:queue)known.put(old.id,old);
                        for(int i=0;i<upcoming.size();i++){
                            Music t=upcoming.get(i);
                            if(t.id.equals(song.id)&&resolved.id.equals(song.id))mergeMetadata(t,false);
                            if(known.containsKey(t.id)&&!placeholder(known.get(t.id).title))upcoming.set(i,known.get(t.id));
                            if(resolved.id.equals(t.id))upcoming.set(i,resolved);
                        }
                        queue=upcoming;
                        if(resolved.id.equals(song.id)&&index()>=0)queue.set(index(),song);
                    }
                    boolean running=r.optBoolean("playing");
                    long age=roomAge(r,sent,received);
                    together=r.optBoolean("together");
                    long wait=Math.max(0,r.optLong("startAt")-r.optLong("serverTime"));
                    boolean held=startDue>0;
                    planStart(running?wait-age:0,false,r.optBoolean("needReady"));
                    int pos=(int)(r.optDouble("position",0)*1000+(running?Math.max(0,age-wait):0));
                    if(blocked()&&song.id.equals(key)){watch(token,0);return;}
                    if(proposed!=null||entering||held||startDue>0||waitingForNetwork||!song.id.equals(key)||(!waitingForSource(resolved)&&(playing!=running||(newRevision||!running)&&Math.abs(roomPositionMs()-pos)>=(running?RoomTiming.SEEK_GAP:41))))
                        apply(resolved.id.equals(song.id)?song:resolved,pos,running);
                    else{
                        reanchor(pos);
                        if(observer!=null)observer.run();
                    }
                    watch(token,0);
                });
            }catch(Exception e){
                main.post(()->{
                    if(!alive||generation!=token)return;
                    busy=false;writing=false;
                    if(proposed!=null){
                        unavailableInRoom("Could not confirm the shared recording. Tap Play to retry.");
                        watchNow();return;
                    }
                    if(e instanceof Music.AccessDenied){
                        if(body!=null&&!entering){watchNow();return;}
                        stopPlayback();toast("Room access ended.");return;
                    }
                    if(entering||e instanceof FileNotFoundException){
                        stopPlayback();toast("Could not join. Check the room code and connection.");
                    }else{
                        offline=true;publish();watch(token,1200);
                    }
                });
            }
        });
    }
}
