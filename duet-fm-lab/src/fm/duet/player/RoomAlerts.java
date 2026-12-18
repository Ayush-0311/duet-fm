package fm.duet.player;

import android.app.*;
import android.os.Build;
import android.content.pm.PackageManager;
import org.json.*;
import java.util.*;

// The service and foreground screen share one member baseline. A heartbeat is not a join.
final class RoomAlerts {
    static final int ID=28;
    private String code="";
    private int version=-1;
    private Map<String,String> seen;
    private final Playback service;
    private final RoomTone tone;
    RoomAlerts(Playback service){this(service,null);}
    RoomAlerts(Playback service,Runnable sound){
        this.service=service;
        tone=new RoomTone(service,"room-joins",R.raw.room_join,sound);
        service.getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel("room-joins","Room joins",NotificationManager.IMPORTANCE_DEFAULT));
    }
    boolean audible(){return tone.audible();}
    void reset(){
        tone.release();
        code="";version=-1;seen=null;
        service.getSystemService(NotificationManager.class).cancel(ID);
    }
    JSONArray observe(JSONObject snapshot,boolean background){
        String next=snapshot.optString("code"),me=snapshot.optString("me");
        JSONArray rows=snapshot.optJSONArray("members"),names=new JSONArray();
        if(next.isEmpty()||rows==null||!next.equals(service.room))return names;
        if(!code.equals(next)){reset();code=next;tone.prepare();}
        int incoming=snapshot.optInt("version",0);
        if(incoming<version)return names;
        version=incoming;
        Map<String,String> now=new HashMap<>();
        for(int i=0;i<rows.length();i++){
            JSONObject m=rows.optJSONObject(i);
            if(m==null)continue;
            String id=m.optString("id"),joined=m.optString("joined",id);
            if(id.isEmpty()||id.equals(me))continue;
            now.put(id,joined);
            if(seen!=null&&!joined.equals(seen.get(id)))names.put(m.optString("name","Guest"));
        }
        seen=now;
        if(!background&&names.length()>0)tone.signal();
        if(background&&names.length()>0){
            if(Build.VERSION.SDK_INT>=33&&service.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return names;
            String text=names.length()==1?names.optString(0)+" joined the room":names.length()+" listeners joined the room";
            Notification note=new Notification.Builder(service,"room-joins").setSmallIcon(R.drawable.wave)
                .setContentTitle("Duet FM · Listening together").setContentText(text)
                .setContentIntent(service.home()).setAutoCancel(true).setTimeoutAfter(45000)
                .setVisibility(Notification.VISIBILITY_PRIVATE).build();
            try{service.getSystemService(NotificationManager.class).notify(ID,note);}catch(SecurityException ignored){}
        }
        return names;
    }
}