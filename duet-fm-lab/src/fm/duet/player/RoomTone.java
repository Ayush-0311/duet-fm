package fm.duet.player;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.SoundPool;

// Short in-app cues use the notification volume without changing music focus.
final class RoomTone {
    private final Playback service;
    private final String channelId;
    private final int resource;
    private SoundPool tones;
    private int sample;
    private boolean loaded;
    private long pendingUntil;
    private final Runnable play;

    RoomTone(Playback service,String channelId,int resource,Runnable sound){
        this.service=service;this.channelId=channelId;this.resource=resource;
        play=sound!=null?sound:this::playTone;
    }
    // Use the notification route. Never pause, seek or request focus from the music player.
    void prepare(){
        if(tones!=null)return;
        try{
            tones=new SoundPool.Builder().setMaxStreams(1).setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()).build();
            tones.setOnLoadCompleteListener((pool,id,status)->{
                if(pool!=tones||id!=sample||status!=0)return;
                loaded=true;
                if(pendingUntil>android.os.SystemClock.elapsedRealtime()&&service.foreground)signal();
                pendingUntil=0;
            });
            sample=tones.load(service,resource,1);
        }catch(RuntimeException unavailable){release();}
    }
    void release(){
        if(tones!=null){tones.release();tones=null;}
        sample=0;loaded=false;pendingUntil=0;
    }
    void signal(){
        // The on-screen banner remains available if the sound is muted or unavailable.
        try{if(audible())play.run();}catch(RuntimeException ignored){}
    }
    private void playTone(){
        if(!loaded){
            pendingUntil=android.os.SystemClock.elapsedRealtime()+700;
            return;
        }
        if(tones!=null&&sample!=0)tones.play(sample,.55f,.55f,1,0,1f);
    }
    boolean audible(){
        AudioManager audio=service.getSystemService(AudioManager.class);
        NotificationManager manager=service.getSystemService(NotificationManager.class);
        NotificationChannel channel=manager.getNotificationChannel(channelId);
        return audio.getRingerMode()==AudioManager.RINGER_MODE_NORMAL
            &&!audio.isStreamMute(AudioManager.STREAM_NOTIFICATION)
            &&manager.getCurrentInterruptionFilter()==NotificationManager.INTERRUPTION_FILTER_ALL
            &&channel!=null&&channel.getImportance()>=NotificationManager.IMPORTANCE_DEFAULT&&channel.getSound()!=null;
    }
}
