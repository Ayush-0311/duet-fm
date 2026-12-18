package fm.duet.player;

// Estimate only the delay not already reflected by Media3. Output timestamps
// describe the Android route, not the acoustics inside a wireless headset.
final class OutputClock {
    private long frame=-1,stamp,next;
    private int stable,candidate,offset;
    void clear(){frame=-1;stamp=next=stable=candidate=offset=0;}
    int offset(){return offset;}
    boolean due(long now){return now>=next;}
    void unavailable(long now){next=now+2000;stable=0;frame=-1;offset=0;}
    void sample(long now,long nanos,long when,long frames,long head,int hz,long elapsedMedia){
        next=now+400;
        long age=(nanos-when)/1000000;
        if(hz<8000||age < -400||age>500||frames<0){unavailable(now);return;}
        long dt=(when-stamp)/1000000;
        boolean advancing=frame>=0&&frames>frame&&dt>0&&
            Math.abs((frames-frame)*1000/hz-dt)<=Math.max(24,dt/20);
        stamp=when;frame=frames;
        // A route may keep reporting fresh timestamps with a frozen or reset
        // frame counter. Retire the estimate until three new samples agree.
        if(!advancing){stable=0;offset=0;return;}
        long presented=frames*1000/hz+age;
        long residual=Math.min(head*1000/hz-presented,elapsedMedia-presented);
        if(residual < -35||residual>350){unavailable(now);return;}
        int ms=residual<18?0:(int)residual;
        if(stable==0||Math.abs(ms-candidate)>18){candidate=ms;stable=1;return;}
        candidate=(candidate*2+ms)/3;
        if(++stable>=3){offset=candidate;next=now+10000;stable=0;}
    }
}
