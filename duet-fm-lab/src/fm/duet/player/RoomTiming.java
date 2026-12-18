package fm.duet.player;

// All inputs are milliseconds on the same monotonic clock.
final class RoomTiming {
    static final int DEAD_BAND=18, SEEK_GAP=180, SEEK_COOLDOWN=2300;
    private int pending,settled;
    private boolean recovering;
    private long lastSeek=-SEEK_COOLDOWN;
    void reset(){pending=settled=0;recovering=false;lastSeek=-SEEK_COOLDOWN;}
    void sought(long now){pending=settled=0;recovering=true;lastSeek=now;}
    boolean jump(int delta,long now,boolean canStretch){
        return jump(delta,now,canStretch,false);
    }
    boolean jump(int delta,long now,boolean canStretch,boolean bluetooth){
        int gap=Math.abs(delta);
        if(gap<DEAD_BAND){pending=0;return false;}
        boolean repeated=pending!=0&&Integer.signum(delta)==Integer.signum(pending);
        pending=delta;
        if(now-lastSeek<SEEK_COOLDOWN)return false;
        // Ignore transient audio-route changes before moving the playhead.
        if(bluetooth&&gap<450&&(!repeated||gap<235))return false;
        return gap>=SEEK_GAP||(!canStretch&&repeated&&gap>80);
    }
    // A network seek can itself stall the decoder. Don't chase the same
    // residual lag again until the clock has actually settled.
    boolean jumpStreaming(int delta,long now,boolean canStretch,boolean bluetooth){
        int gap=Math.abs(delta);
        if(gap<=35){
            if(++settled>=2)recovering=false;
        }else settled=0;
        int limit=canStretch?(bluetooth?650:550):240;
        boolean persistent=Math.abs(pending)>=limit&&Integer.signum(pending)==Integer.signum(delta);
        pending=gap<DEAD_BAND?0:delta;
        if(now-lastSeek<SEEK_COOLDOWN||gap<limit)return false;
        if(recovering&&(gap<1500||now-lastSeek<6000))return false;
        return persistent||gap>=1500;
    }
    float speed(int delta){
        if(Math.abs(delta)<DEAD_BAND||Integer.signum(delta)!=Integer.signum(pending))return 1f;
        float limit=Math.min(.035f,Math.max(.018f,Math.abs(delta)*.0003f));
        return 1f+Math.max(-limit,Math.min(limit,delta/1800f));
    }
}