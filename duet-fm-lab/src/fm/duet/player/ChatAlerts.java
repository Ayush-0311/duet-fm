package fm.duet.player;

import android.app.*;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import org.json.*;

// Shared by the WebView and the screen-off room poll. Only sequence numbers and
// the unread count are kept in RAM. Message contents never enter notifications.
final class ChatAlerts {
    static final int ID=29;
    static final String CHANNEL="room-messages";
    static final String OPEN="fm.duet.player.OPEN_ROOM_CHAT";
    private final Playback service;
    private final NotificationManager manager;
    private final RoomTone tone;
    private PendingIntent tap;
    private String code="",session="";
    private int version=-1,unread;
    private long latest;
    private boolean posted;

    ChatAlerts(Playback service,Runnable sound){
        this.service=service;
        manager=service.getSystemService(NotificationManager.class);
        NotificationChannel channel=new NotificationChannel(CHANNEL,"Room messages",NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("New messages in your current listening room");
        channel.setSound(Uri.parse("android.resource://"+service.getPackageName()+"/raw/chat_message"),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        manager.createNotificationChannel(channel);
        tone=new RoomTone(service,CHANNEL,R.raw.chat_message,sound);
    }
    int unread(){return unread;}
    private void clear(){
        if(posted)manager.cancel(ID);
        posted=false;unread=0;
    }
    void reset(){
        clear();tone.release();version=-1;latest=0;session=code="";
        if(tap!=null){tap.cancel();tap=null;}
    }
    void read(String room,long through){
        if(service.foreground&&code.equals(room)&&through>=latest)clear();
    }
    int observe(JSONObject r,boolean enabled){
        String next=r.optString("code"),me=r.optString("me");
        if(next.isEmpty()||!next.equals(service.room))return 0;
        if(!enabled){if(!code.isEmpty())reset();return 0;}
        JSONArray rows=r.optJSONArray("chat"),members=r.optJSONArray("members");
        if(me.isEmpty()||rows==null||members==null)return 0;
        int incoming=r.optInt("version");
        if(code.equals(next)&&incoming<version)return 0;
        String joined="";
        for(int i=0;i<members.length();i++){
            JSONObject m=members.optJSONObject(i);
            if(m!=null&&me.equals(m.optString("id"))){joined=m.optString("joined",me);break;}
        }
        boolean initial=!code.equals(next)||(!session.isEmpty()&&!joined.equals(session));
        if(initial){reset();code=next;tone.prepare();}
        version=incoming;session=joined;
        if(joined.isEmpty())return 0;
        int fresh=0;
        // The server returns the same ordered tail on every poll.
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.optJSONObject(i);
            if(row==null)continue;
            long seq=row.optLong("seq");
            if(seq<=latest)continue;
            latest=seq;
            String from=row.optString("id");
            if(!initial&&!from.isEmpty()&&!me.equals(from))fresh++;
        }
        if(service.foreground&&r.optBoolean("chatVisible")){
            clear();return 0;
        }
        if(fresh>0){
            unread+=fresh;
            if(service.foreground)tone.signal();
            else post();
        }
        return fresh;
    }
    private void post(){
        if(Build.VERSION.SDK_INT>=33&&service.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
        if(!manager.areNotificationsEnabled())return;
        if(tap==null){
            Intent open=new Intent(service,Studio.class).setAction(OPEN).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
            tap=PendingIntent.getActivity(service,ID,open,PendingIntent.FLAG_IMMUTABLE);
        }
        String count=unread+(unread==1?" new message":" new messages");
        Notification note=new Notification.Builder(service,CHANNEL)
            .setSmallIcon(R.drawable.wave).setCategory(Notification.CATEGORY_MESSAGE)
            .setContentTitle("Duet FM · Room chat").setContentText(count).setNumber(unread)
            .setContentIntent(tap).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PUBLIC)
            .setTimeoutAfter(180000).build();
        try{manager.notify(ID,note);posted=true;}catch(SecurityException ignored){}
    }
}
