package fm.duet.player;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

// Deterministic player clock for service tests, including rebuffer, route change and failure.
class SimulatedEngine extends AudioEngine {
    private final Handler h=new Handler(Looper.getMainLooper());
    private final int duration,delay;
    private double base;
    private long start;
    boolean running,stall,bt,released;
    int seeks;
    float gain=1,speed=1;
    SimulatedEngine(int duration,int delay){this.duration=duration;this.delay=delay;}
    private final Runnable done=()->{
        if(!released&&isPlaying()){
            pause();if(completed!=null)completed.accept(this);
        }
    };
    @Override void prepare(Uri uri){h.postDelayed(()->{if(!released)prepared.accept(this);},delay);}
    @Override boolean isPlaying(){return running&&!stall&&!released;}
    void plan(){
        h.removeCallbacks(done);
        if(isPlaying())h.postDelayed(done,Math.max(1,(long)Math.ceil((duration-base)/speed)));
    }
    void freeze(){base=getCurrentPosition();start=SystemClock.elapsedRealtime();}
    @Override void start(){freeze();running=true;plan();}
    @Override void pause(){freeze();running=false;plan();}
    @Override int getDuration(){return duration;}
    @Override int getCurrentPosition(){return (int)Math.min(duration,base+(isPlaying()?(SystemClock.elapsedRealtime()-start)*speed:0));}
    @Override void setVolume(float gain){this.gain=gain;}
    @Override void setSpeed(float speed){freeze();this.speed=speed;plan();}
    @Override int getAudioSessionId(){return 33;}
    @Override void seekTo(int ms){
        seeks++;base=ms;start=SystemClock.elapsedRealtime();plan();
        h.post(()->{if(!released&&seekComplete!=null)seekComplete.accept(this);});
    }
    void stall(boolean b){freeze();stall=b;plan();buffering.accept(this,b);}
    @Override void release(){released=true;h.removeCallbacksAndMessages(null);}
    @Override boolean bluetooth(){return bt;}
}
