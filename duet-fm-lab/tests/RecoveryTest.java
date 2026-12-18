package fm.duet.player;

import static org.junit.Assert.*;
import android.os.Looper;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class RecoveryTest {
    static final String ID=LabSource.key("A_9Pnq-3eD2");
    static final String OTHER=LabSource.key("B_9Pnq-3eD2");
    static final Music original=new Music(ID,"Night Walk","Echo Park & Nova","",148);
    static Music item(String id){return new Music(id,"Night Walk","Echo Park","",148);}
    public static class Player extends Playback {
        volatile boolean unavailable=true;
        String broken=ID;
        volatile int lookups;
        CountDownLatch hold,ack;
        SimulatedEngine decoder;
        volatile JSONObject post;
        boolean conflict;
        @Override JSONObject exchange(String url,JSONObject body,String key)throws Exception{
            if(body==null)throw new java.io.IOException();
            post=body;
            if(ack!=null)ack.await(2,TimeUnit.SECONDS);
            JSONObject response=new JSONObject(body.toString()).put("revision",body.getInt("revision")+1);
            if(conflict)response.put("track",ID).put("playing",false).put("conflict",true)
                .put("queue",new JSONArray().put(new JSONObject().put("id",ID).put("duration",148)
                .put("title","Night Walk").put("artist","Echo Park")));
            return response.put("serverTime",100000).put("roomProtocol",2);
        }
        boolean disconnected(){return false;}
        String resolveLab(String id,boolean firstRoute)throws Exception{
            if(unavailable&&id.equals(broken))throw new java.io.IOException();
            return "https://test.googlevideo.com/track";
        }
        Music nextBackup(Recording.Plan plan){
            lookups++;
            if(hold!=null)try{hold.await(1,TimeUnit.SECONDS);}catch(InterruptedException e){return null;}
            return super.nextBackup(plan);
        }
    }
    Player p;
    @Before public void setup(){
        p=Robolectric.buildService(Player.class).create().get();
        p.engineFactory=()->p.decoder=new SimulatedEngine(148000,20);
        p.getSharedPreferences("lab",0).edit().putBoolean("enabled",true).commit();
        p.attach(true);
    }
    @After public void stop(){p.onDestroy();}
    void tick(int ms){Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms));}
    void waitReady()throws Exception{
        for(int i=0;i<60&&!p.ready;i++){Thread.sleep(8);tick(50);}
        assertTrue(p.playing&&p.ready);
    }
    JSONObject command(boolean room)throws Exception{
        JSONArray rows=new JSONArray();
        for(String id:List.of(ID,OTHER,"au:backup1","au:backup2","au:backup3"))
            rows.put(new JSONObject().put("id",id).put("duration",148).put("title","Night Walk").put("artist","Echo Park"));
        return new JSONObject().put("queue",rows).put("id",ID).put("play",true)
            .put("key","1234567890abcdef1234567890abcdef").put("room",room?"ABCDEF":"")
            .put("revision",4).put("extra",false).put("position",18);
    }
    @Test public void roomPromotesPreparedSourceForAllThenAcceptsPause()throws Exception{
        JSONObject message=command(true);
        p.fromStudio(message);waitReady();tick(900);
        assertEquals(OTHER,p.song.id);assertEquals("ABCDEF",p.room);assertEquals(5,p.revision);
        assertTrue(p.position()>=18000);assertEquals(1,p.lookups);
        assertEquals("set",p.post.getString("action"));assertTrue(p.post.getBoolean("prepare"));
        assertEquals(4,p.post.getInt("revision"));assertEquals(OTHER,p.post.getString("track"));
        assertFalse(p.post.toString().contains("https://"));assertFalse(p.post.toString().contains(ID));
        assertEquals(1,p.post.getJSONArray("queue").length());
        var m=p.decoder;
        message.put("id",OTHER).put("queue",p.post.getJSONArray("queue"));
        p.fromStudio(message.put("revision",6).put("play",false).put("position",19));
        assertFalse(p.playing);tick(400);
        p.fromStudio(message.put("revision",7).put("play",true));tick(500);
        assertSame(m,p.decoder);assertTrue(p.playing&&p.ready);assertEquals(1,p.lookups);
        Player guest=Robolectric.buildService(Player.class).create().get();
        guest.engineFactory=()->guest.decoder=new SimulatedEngine(148000,20);guest.attach(true);
        try{
            guest.fromStudio(message.put("position",p.roomPositionMs()/1000d));
            for(int i=0;i<50&&!guest.ready;i++){Thread.sleep(8);tick(50);}
            tick(1400);assertTrue(guest.ready&&guest.playing);
            assertEquals(p.song.id,guest.song.id);assertEquals(p.roomPositionMs(),guest.roomPositionMs(),60);
        }finally{guest.onDestroy();}
    }
    @Test public void hostLockNeverPlaysPrivateBackup()throws Exception{
        p.fromStudio(command(true).put("hostOnly",true));
        for(int i=0;i<40&&p.playing;i++){Thread.sleep(8);tick(50);}
        assertFalse(p.playing);assertEquals(0,p.lookups);assertNull(p.post);
    }
    @Test public void serverConflictWinsOverReplacement()throws Exception{
        p.conflict=true;p.fromStudio(command(true));
        for(int i=0;i<80&&p.playing;i++){Thread.sleep(8);tick(50);}
        assertNotNull(p.post);assertFalse(p.playing);assertEquals(ID,p.song.id);
        assertEquals(5,p.revision);assertEquals(1,p.lookups);
    }
    @Test public void shortDecoderCannotCutOffRoom()throws Exception{
        p.unavailable=false;
        JSONObject msg=command(true).put("position",0);
        p.engineFactory=()->p.decoder=new SimulatedEngine(146000,20);
        p.fromStudio(msg);waitReady();tick(146300);
        assertNull(p.post);tick(2100);
        for(int i=0;i<40&&p.post==null;i++){Thread.sleep(10);tick(30);}
        assertNotNull(p.post);assertEquals("advance",p.post.optString("action"));
    }
    @Test public void brokenBackupsAreBoundedAndRetiredPlayerIgnored()throws Exception{
        p.fromStudio(command(false));waitReady();
        for(int i=1;i<=3;i++){
            assertEquals(i,p.lookups);
            var previous=p.decoder;previous.failed.accept(previous);
            previous.failed.accept(previous);
            if(i<3){waitReady();assertNotSame(previous,p.decoder);}
        }
        tick(5000);assertFalse(p.playing);assertEquals(3,p.lookups);
    }
    @Test public void midTrackRecoveryKeepsPosition()throws Exception{
        p.unavailable=false;p.fromStudio(command(false));waitReady();tick(3000);
        int start=p.position();p.unavailable=true;p.decoder.failed.accept(p.decoder);
        waitReady();assertEquals(start,p.position(),300);assertEquals(1,p.lookups);
    }
    @Test public void delayedLookupCannotOverrideSkip()throws Exception{
        p.hold=new CountDownLatch(1);
        p.fromStudio(command(false));
        for(int i=0;i<40&&p.lookups==0;i++){Thread.sleep(10);tick(50);}
        assertEquals(1,p.lookups);
        p.command(p.queue.get(2),0,true);p.hold.countDown();tick(300);Thread.sleep(40);tick(150);
        assertEquals("au:backup1",p.song.id);assertTrue(p.playing&&p.ready);
    }
    @Test public void ignoresBadTimelinesVariantsAndDisabledSources(){
        var options=new Recording.Plan(original,List.of(original,item("js:abcdefgh"),item(OTHER),
            item("au:good"),item("au:good"),item("au:good2")),false,false);
        assertEquals("au:good",options.next().id);assertEquals("au:good2",options.next().id);
        options.cancelled=true;assertNull(options.next());
        assertFalse(Recording.matches(original,"Night Walk","Echo Park Fan Club",148));
        assertFalse(Recording.matches(original,"Night Walk","Echo Park",151));
        assertFalse(Recording.matches(original,"Night Walk (Karaoke)","Echo Park",148));
        assertFalse(Recording.matches(original,"Night Walk (Slowed)","Echo Park",148));
        assertTrue(Recording.matches(original,"Echo Park - Night Walk (Official Audio)","Echo Park - Topic",147));
    }
    @Test public void oldRecoveryDoesNotExpireDuringPlayback()throws Exception{
        var plan=new Recording.Plan(original,List.of(original,item(OTHER),item("au:backup1")),true,true);
        assertEquals(OTHER,plan.next().id);tick(60000);
        assertEquals("au:backup1",plan.next().id);
        var excluded=new Recording.Plan(original,List.of(item(OTHER),item("au:backup2")),true,true);
        excluded.exclude(Set.of(OTHER));assertEquals("au:backup2",excluded.next().id);
    }
    @Test public void pauseWhileBackupLoadsNeverPublishesNewTrack()throws Exception{
        p.hold=new CountDownLatch(1);
        JSONObject msg=command(true);
        p.fromStudio(msg);
        for(int i=0;i<40&&p.lookups==0;i++){Thread.sleep(8);tick(50);}
        assertEquals(1,p.lookups);
        p.fromStudio(msg.put("revision",5).put("play",false));
        p.hold.countDown();Thread.sleep(30);tick(300);
        assertFalse(p.playing);assertNull(p.post);
    }
    @Test public void endOfQueueDoesNotRestartFirstSong()throws Exception{
        p.unavailable=false;
        p.fromStudio(command(false).put("id","au:backup3").put("position",147));waitReady();
        tick(1500);assertFalse(p.playing);assertEquals("au:backup3",p.song.id);
    }
    @Test public void stableOutputClockDoesNotCountPlayerCompensationTwice(){
        for(int delay:new int[]{0,75,160,290}){
            OutputClock bt=new OutputClock(),corrected=new OutputClock();
            for(int i=0;i<5;i++){
                long t=1000+i*400,frames=(t-delay)*48;
                bt.sample(t,t*1000000,t*1000000,frames,t*48,48000,t);
                corrected.sample(t,t*1000000,t*1000000,frames,t*48,48000,t-delay);
            }
            assertEquals(delay,bt.offset());assertEquals(0,corrected.offset());
            bt.unavailable(5000);assertEquals(0,bt.offset());
            bt.sample(5300,5300000000L,1500000,5000,100000,48000,5300);
            assertEquals(0,bt.offset());
        }
    }
    @Test public void replacementReplyCannotOverrideNewerRemoteSkip()throws Exception{
        p.ack=new CountDownLatch(1);
        JSONObject msg=command(true);
        p.fromStudio(msg);
        for(int i=0;i<80&&p.post==null;i++){Thread.sleep(8);tick(50);}
        assertNotNull(p.post);assertFalse(p.decoder.isPlaying());
        assertFalse(p.ready);assertEquals(ID,p.song.id);
        p.fromStudio(msg.put("revision",6).put("id","au:backup2").put("position",0));
        p.ack.countDown();Thread.sleep(40);tick(500);
        assertEquals("au:backup2",p.song.id);assertEquals(6,p.revision);
        assertTrue(p.playing&&p.ready);
    }
    @Test public void lastTrackInRoomStopsInsteadOfWrapping()throws Exception{
        p.fromStudio(command(true).put("id","au:backup3").put("position",145));
        waitReady();tick(4000);
        for(int i=0;i<50&&p.playing;i++){Thread.sleep(8);tick(50);}
        assertEquals("set",p.post.getString("action"));
        assertEquals("au:backup3",p.post.getString("track"));
        assertFalse(p.post.getBoolean("playing"));assertFalse(p.playing);
    }
    @Test public void staleWatchdogCannotInterruptNewSong()throws Exception{
        p.unavailable=false;
        p.fromStudio(command(false));waitReady();
        p.decoder.stall(true);
        p.fromStudio(command(false).put("id","au:backup2"));waitReady();
        SimulatedEngine next=p.decoder;tick(16500);
        assertSame(next,p.decoder);assertTrue(next.isPlaying());assertEquals(0,p.lookups);
    }
    @Test public void stalledBackupFallsThroughWithoutRestart()throws Exception{
        p.fromStudio(command(false));waitReady();tick(60000);
        assertEquals(1,p.lookups);int pos=p.position();
        p.decoder.stall(true);tick(15100);waitReady();
        assertEquals(2,p.lookups);assertEquals(pos,p.position(),260);
    }
    @Test public void pausedStallGetsFreshDeadlineOnResume()throws Exception{
        p.unavailable=false;
        JSONObject d=command(false);p.fromStudio(d);waitReady();
        SimulatedEngine first=p.decoder;first.stall(true);tick(500);
        p.fromStudio(d.put("play",false));tick(18000);
        assertSame(first,p.decoder);assertFalse(p.playing);
        p.fromStudio(d.put("play",true));tick(14000);assertSame(first,p.decoder);
        first.stall(true);tick(1250);waitReady();
        assertNotSame(first,p.decoder);assertTrue(first.released);
        assertTrue(p.decoder.isPlaying());assertEquals(18000,p.position(),500);
    }
    @Test public void pausedPreparationCannotLoseTimeout()throws Exception{
        p.unavailable=false;
        p.engineFactory=()->p.decoder=new SimulatedEngine(148000,90000);
        JSONObject d=command(false);p.fromStudio(d);tick(100);
        SimulatedEngine first=p.decoder;
        p.fromStudio(d.put("play",false));tick(15000);
        assertSame(first,p.decoder);
        p.engineFactory=()->p.decoder=new SimulatedEngine(148000,20);
        p.fromStudio(d.put("play",true));tick(12200);waitReady();
        assertTrue(first.released);assertTrue(p.decoder.isPlaying());
    }
    @Test public void bluetoothFrozenCounterClearsAndRelearnsOffset(){
        OutputClock c=new OutputClock();
        for(int i=0;i<5;i++){
            long t=1000+i*400;c.sample(t,t*1000000,t*1000000,(t-160)*48,t*48,48000,t);
        }
        assertEquals(160,c.offset());
        for(int i=0;i<11;i++){
            long t=13000+i*400;c.sample(t,t*1000000,t*1000000,2440*48,t*48,48000,t);
            assertEquals(0,c.offset());
        }
        for(int i=0;i<5;i++){
            long t=18000+i*400;c.sample(t,t*1000000,t*1000000,(t-80)*48,t*48,48000,t);
        }
        assertEquals(80,c.offset());
    }
    @Test public void wordsInNamesAreNotEditionTags(){
        Music mix=new Music(ID,"Black Magic","Little Mix","",210);
        assertTrue(Recording.matches(mix,"Little Mix - Black Magic (Official Audio)","Little Mix - Topic",210));
        assertTrue(Recording.usable(new Music(ID,"Live While We're Young","One Direction","",200)));
        for(String tag:List.of(" (Live)"," [Live at Wembley]"," - Live"," (Club Mix)"," Remix"))
            assertFalse(Recording.usable(new Music(ID,"Black Magic"+tag,"Little Mix","",210)));
        Music guest=new Music(OTHER,"Night Walk","Echo Park, Artist Two","",148);
        assertFalse(Recording.equivalent(original,guest));
        assertEquals(2,Recording.replace(List.of(original,guest),original,item("au:test")).size());
        assertEquals(2,Recording.replace(List.of(original,guest),original,
            new Music("au:test","Night Walk","Echo Park, Nova","",148)).size());
    }
    @Test public void oppositeFailuresConvergeOnCommonId()throws Exception{
        p.fromStudio(command(true));waitReady();tick(900);
        assertEquals(OTHER,p.song.id);assertTrue(p.post.getBoolean("fallback"));
        Player guest=Robolectric.buildService(Player.class).create().get();
        guest.broken=OTHER;guest.attach(true);
        guest.engineFactory=()->guest.decoder=new SimulatedEngine(148000,20);
        try{
            JSONObject d=command(true).put("id",OTHER).put("revision",5)
                .put("failedTracks",new JSONArray().put(ID));
            guest.fromStudio(d);
            for(int i=0;i<80&&!guest.ready;i++){Thread.sleep(8);tick(50);}
            tick(900);assertTrue(guest.ready);assertEquals("au:backup1",guest.song.id);
            p.fromStudio(d.put("id",guest.song.id).put("revision",6)
                .put("failedTracks",new JSONArray().put(ID).put(OTHER))
                .put("position",guest.roomPositionMs()/1000d));
            waitReady();tick(1800);
            assertEquals(guest.song.id,p.song.id);assertEquals(guest.roomPositionMs(),p.roomPositionMs(),70);
            assertEquals(1,p.lookups);assertEquals(1,guest.lookups);
        }finally{guest.onDestroy();}
    }
    @Test public void oldServerNeverProposesTheSameReplacementTwice()throws Exception{
        p.fromStudio(command(true));waitReady();assertEquals(OTHER,p.song.id);
        p.fromStudio(command(true).put("revision",6));waitReady();
        assertEquals("au:backup1",p.song.id);
        p.fromStudio(command(true).put("revision",8));waitReady();
        assertEquals("au:backup2",p.song.id);
        p.fromStudio(command(true).put("revision",10));
        for(int i=0;i<60&&p.playing;i++){Thread.sleep(8);tick(50);}
        assertFalse(p.playing);assertEquals(3,p.lookups);
    }
}
