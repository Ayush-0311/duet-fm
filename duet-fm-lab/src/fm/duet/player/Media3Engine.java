package fm.duet.player;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioTrack;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import androidx.media3.common.*;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.*;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import okhttp3.OkHttpClient;
import java.util.concurrent.TimeUnit;
import androidx.media3.exoplayer.*;
import androidx.media3.exoplayer.audio.*;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import java.util.Locale;
import java.lang.ref.WeakReference;

// One decoder per active or preloaded track. The service owns audio focus and MediaSession.
@androidx.annotation.OptIn(markerClass=UnstableApi.class)
final class Media3Engine extends AudioEngine implements Player.Listener {
    // Share sockets across queue transitions. Race alternate IP routes when one family stalls.
    static final OkHttpClient streamingClient=new OkHttpClient.Builder()
        .fastFallback(true).retryOnConnectionFailure(true)
        .followSslRedirects(false)
        .connectTimeout(4,TimeUnit.SECONDS).readTimeout(10,TimeUnit.SECONDS).build();
    // Keep the request and the resulting stream on the same IP family.
    // A separate pool prevents a previous IPv6 connection being reused here.
    private static final OkHttpClient mediaV4=streamingClient.newBuilder()
        .connectionPool(new okhttp3.ConnectionPool())
        .dns(host->LabSource.mediaRoutes(okhttp3.Dns.SYSTEM.lookup(host)))
        .fastFallback(false).connectTimeout(2500,TimeUnit.MILLISECONDS).build();
    private final ExoPlayer exo;
    private final Handler main=new Handler(Looper.getMainLooper());
    private volatile WeakReference<AudioTrack> output=new WeakReference<>(null);
    private boolean ready,waiting,seeking,released,terminal,bluetooth;
    private int checkpoint,frameOrigin;
    private final OutputClock outputClock=new OutputClock();
    private int deviceId=-1;
    private AudioTrack measured;
    private boolean normalRate=true;
    @Override int routeDelayMs(){
        AudioTrack track=output.get();
        if(released||track==null||!bluetooth)return 0;
        long now=android.os.SystemClock.elapsedRealtime();
        if(track!=measured){measured=track;outputClock.clear();}
        if(!seeking&&normalRate&&exo.isPlaying()&&outputClock.due(now)){
            android.media.AudioTimestamp stamp=new android.media.AudioTimestamp();
            try{
                if(track.getTimestamp(stamp)){
                    outputClock.sample(now,System.nanoTime(),stamp.nanoTime,stamp.framePosition,
                        Integer.toUnsignedLong(track.getPlaybackHeadPosition()),track.getSampleRate(),
                        exo.getCurrentPosition()-frameOrigin);
                }else outputClock.unavailable(now);
            }catch(IllegalStateException e){outputClock.unavailable(now);}
        }
        return outputClock.offset();
    }

    Media3Engine(Context context){
        Context app=context.getApplicationContext();
        DefaultRenderersFactory renderers=new DefaultRenderersFactory(app){
            @Override protected AudioSink buildAudioSink(Context ctx,boolean floating,boolean params){
                return new DefaultAudioSink.Builder(ctx)
                    .setAudioTrackProvider((config,attrs,session,owner)->{
                        AudioTrack track=DefaultAudioSink.AudioTrackProvider.DEFAULT.getAudioTrack(config,attrs,session,owner);
                        output=new WeakReference<>(track);
                        return track;
                    }).build();
            }
        };
        OkHttpDataSource.Factory http=new OkHttpDataSource.Factory(
            request->(preferIpv4?mediaV4:streamingClient).newCall(request))
            .setUserAgent("DuetFM/"+BuildConfig.VERSION_NAME+" (Android)");
        DefaultMediaSourceFactory media=new DefaultMediaSourceFactory(new DefaultDataSource.Factory(app,http))
            .setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy(1));
        DefaultLoadControl buffers=new DefaultLoadControl.Builder()
            .setBufferDurationsMsForStreaming(24000,65000,1800,3500)
            .setBufferDurationsMsForLocalPlayback(4000,12000,250,500)
            .setBackBuffer(10000,false).setPrioritizeTimeOverSizeThresholds(true).build();
        exo=new ExoPlayer.Builder(app,renderers).setMediaSourceFactory(media).setLoadControl(buffers)
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),false)
            .setUsePlatformDiagnostics(false).setWakeMode(C.WAKE_MODE_LOCAL).build();
        exo.setTrackSelectionParameters(exo.getTrackSelectionParameters().buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO,true).setTrackTypeDisabled(C.TRACK_TYPE_TEXT,true).build());
        exo.addListener(this);
    }
    @Override void prepare(Uri uri){
        exo.setMediaItem(MediaItem.fromUri(uri));exo.prepare();
    }
    @Override public void onPlaybackStateChanged(int state){
        if(released||terminal)return;
        if(state==Player.STATE_BUFFERING&&ready&&!waiting){
            waiting=true;
            if(buffering!=null)buffering.accept(this,true);
        }else if(state==Player.STATE_READY){
            boolean initial=!ready;
            ready=true;
            if(waiting){waiting=false;if(buffering!=null)buffering.accept(this,false);}
            if(initial&&prepared!=null)prepared.accept(this);
            finishSeek();
        }else if(state==Player.STATE_ENDED){
            checkpoint=Math.max(getCurrentPosition(),getDuration());terminal=true;
            main.post(()->{if(!released&&terminal&&completed!=null)completed.accept(this);});
        }
    }
    @Override public void onPlayerError(PlaybackException e){
        if(released||terminal)return;
        // Freeze the last known position before the failing renderer is discarded.
        getCurrentPosition();terminal=true;
        main.post(()->{if(!released&&failed!=null)failed.accept(this);});
    }
    @Override public void onAudioSessionIdChanged(int id){
        if(!released&&id>0&&ready&&sessionChanged!=null)sessionChanged.accept(this);
    }
    // Keep an in-memory recovery point even when the UI is asleep.
    private final Runnable sample=new Runnable(){
        @Override public void run(){
            if(released||terminal||!exo.isPlaying())return;
            getCurrentPosition();main.postDelayed(this,500);
        }
    };
    @Override public void onIsPlayingChanged(boolean playing){
        main.removeCallbacks(sample);
        if(playing&&!released)main.postDelayed(sample,500);
    }
    @Override void start(){exo.play();}
    @Override void pause(){exo.pause();}
    @Override boolean isPlaying(){return exo.isPlaying();}
    @Override void setSpeed(float value){exo.setPlaybackParameters(new PlaybackParameters(value,1f));normalRate=value==1f;}
    @Override void setVolume(float value){exo.setVolume(Math.max(0,Math.min(1,value)));}
    @Override int getAudioSessionId(){return exo.getAudioSessionId();}
    @Override int getCurrentPosition(){
        if(!released&&!terminal){
            long now=exo.getCurrentPosition();
            if(now>=0&&(now>0||checkpoint==0||seeking))checkpoint=(int)Math.min(Integer.MAX_VALUE,now);
        }
        return checkpoint;
    }
    @Override int getDuration(){
        long duration=exo.getDuration();
        return duration<=0?0:(int)Math.min(Integer.MAX_VALUE,duration);
    }
    @Override int bufferedMs(){return (int)Math.max(0,exo.getTotalBufferedDuration());}
    @Override void seekTo(int ms){
        outputClock.clear();frameOrigin=ms;terminal=false;seeking=true;checkpoint=ms;exo.seekTo(ms);
        // A seek served entirely from the current buffer can stay READY.
        main.post(this::finishSeek);
    }
    private void finishSeek(){
        if(released||!seeking||exo.getPlaybackState()!=Player.STATE_READY)return;
        seeking=false;
        if(seekComplete!=null)seekComplete.accept(this);
    }
    @Override boolean bluetooth(){
        AudioTrack track=output.get();
        if(track!=null&&!released)try{
            AudioDeviceInfo device=track.getRoutedDevice();
            if(device!=null){
                if(device.getId()!=deviceId){deviceId=device.getId();outputClock.clear();}
                bluetooth=isBluetooth(device.getType());
            }
        }catch(IllegalStateException ignored){}
        return bluetooth;
    }
    static boolean isBluetooth(int type){
        return type==AudioDeviceInfo.TYPE_BLUETOOTH_A2DP||type==AudioDeviceInfo.TYPE_BLUETOOTH_SCO
            ||(android.os.Build.VERSION.SDK_INT>=28&&type==AudioDeviceInfo.TYPE_HEARING_AID)
            ||(android.os.Build.VERSION.SDK_INT>=31&&(type==AudioDeviceInfo.TYPE_BLE_HEADSET||type==AudioDeviceInfo.TYPE_BLE_SPEAKER))
            ||(android.os.Build.VERSION.SDK_INT>=33&&type==AudioDeviceInfo.TYPE_BLE_BROADCAST);
    }
    @Override String format(){return label(exo.getAudioFormat());}
    static String label(Format f){
        if(f==null||f.sampleMimeType==null)return "";
        String name;
        switch(f.sampleMimeType){
            case "audio/mp4a-latm":name="AAC";break;
            case "audio/mpeg":name="MP3";break;
            case "audio/raw":name="PCM";break;
            default:name=f.sampleMimeType.replace("audio/","").toUpperCase(Locale.ROOT);
        }
        int bitrate=f.averageBitrate;
        if(bitrate>0&&!name.equals("FLAC")&&!name.equals("PCM"))return name+" · "+Math.round(bitrate/1000f)+" kbps";
        return f.sampleRate>0?name+" · "+String.format(Locale.ROOT,"%.1f",f.sampleRate/1000f).replace(".0","")+" kHz":name;
    }
    @Override void release(){
        if(released)return;
        released=true;main.removeCallbacksAndMessages(null);output.clear();
        exo.removeListener(this);exo.release();
    }
}
