package fm.duet.player;
import static org.junit.Assert.*;
import android.content.Intent;
import android.os.Looper;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import java.time.Duration;
@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class LabTest {
    static final String ID=LabSource.key("A_9Pnq-3eD2");
    public static class MockPlayback extends Playback {
        volatile int calls;
        boolean fail,offlineTest;
        int backupCalls;
        boolean disconnected(){return offlineTest;}
        Music nextBackup(Recording.Plan plan){backupCalls++;return plan.allowExtra?new Music("au:tst","Sample","Tester","",148):null;}

        String resolveLab(String id,boolean firstRoute)throws Exception{
            calls++;
            if(fail)throw new java.io.IOException();
            return "https://test.googlevideo.com/audio?local-token";
        }
    }
    @Test public void routePreferenceKeepsIpv6OnlyNetworks()throws Exception{
        var v6=java.net.InetAddress.getByName("::1");
        var v4=java.net.InetAddress.getByName("127.0.0.1");
        var both=java.util.List.of(v6,v4);
        assertEquals(java.util.List.of(v4,v6),LabSource.mediaRoutes(both));
        assertEquals(v6,both.get(0));
        assertEquals(java.util.List.of(v6),LabSource.mediaRoutes(java.util.List.of(v6)));
    }
    @Test public void localProtocolIsDisjoint(){
        assertTrue(ID.matches("local:[a-f0-9]{64}"));
        assertEquals("A_9Pnq-3eD2",LabSource.decode(ID));
        assertNull(LabSource.decode("local:"+"b".repeat(64)));
        assertNull(LabSource.decode(LabSource.PREFIX+"00".repeat(11)));
        assertNull(LabSource.decode(ID+"2"));
        assertTrue(LabSource.allowed("https://rr1.googlevideo.com/a",true));
        assertFalse(LabSource.allowed("https://rr1.googlevideo.com.evil.example/a",true));
        assertFalse(LabSource.allowed("https://foo@rr1.googlevideo.com/a",true));
        assertFalse(LabSource.allowed("http://www.youtube.com/",false));
    }
    MockPlayback p;
    @Before public void setup(){
        p=Robolectric.buildService(MockPlayback.class).create().get();
        p.engineFactory=()->new SimulatedEngine(148000,20);
        p.attach(true);
        enable(false);
    }
    void enable(boolean on){p.getSharedPreferences("lab",0).edit().putBoolean("enabled",on).commit();p.sourceChanged();}
    void play()throws Exception{
        JSONObject row=new JSONObject().put("id",ID).put("duration",148).put("title","Sample").put("image","https://invalid.example/");
        p.fromStudio(new JSONObject().put("id",ID).put("queue",new JSONArray().put(row).put(new JSONObject().put("id",0)))
           .put("key","1234567890abcdef1234567890abcdef").put("play",true).put("lab",true));
        for(int i=0;i<30;i++){
            Thread.sleep(5);tick(50);if(p.ready||!p.playing)break;
        }
    }
    void tick(int ms){Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms));}
    @Test public void freshInstallStartsEnabledAndRemembersOptOut(){
        p.getSharedPreferences("lab",0).edit().clear().commit();
        assertTrue(Music.labEnabled(p));
        enable(false);assertFalse(Music.labEnabled(p.getApplicationContext()));
    }
    @Test public void respectsOptOutAndKeepsLockControls()throws Exception {
        play();
        assertEquals(0,p.calls);assertFalse(p.playing);
        enable(true);play();
        assertEquals(1,p.calls);assertTrue(p.ready&&p.playing);
        assertFalse(p.song.device());assertTrue(p.song.online());assertFalse(p.song.video());
        assertEquals(LabSource.art("A_9Pnq-3eD2"),p.song.image);
        assertFalse(p.restore().contains("local-token"));
        p.attach(false);int start=p.position();tick(5000);
        assertTrue(p.position()>=start+4900);
        assertNotNull(Shadows.shadowOf(p).getLastForegroundNotification());
        p.onStartCommand(new Intent().setAction("Toggle"),0,1);assertFalse(p.playing);
        p.onStartCommand(new Intent().setAction("Toggle"),0,2);assertTrue(p.playing);
        enable(false);assertFalse(p.playing);
    }
    @Test public void failedMediaStartRetriesSameTrackOnceOnDefaultRoute()throws Exception{
        enable(true);
        SimulatedEngine[] current=new SimulatedEngine[1];
        p.engineFactory=()->current[0]=new SimulatedEngine(148000,20);
        play();assertTrue(p.ready&&current[0].preferIpv4);
        current[0].failed.accept(current[0]);
        for(int i=0;i<40&&!p.ready;i++){Thread.sleep(10);tick(50);}
        assertTrue(p.ready&&p.playing);assertFalse(current[0].preferIpv4);
        assertEquals(2,p.calls);assertEquals(ID,p.song.id);
        current[0].failed.accept(current[0]);tick(500);
        assertFalse(p.playing);assertEquals(2,p.calls);
    }
    @Test public void unavailableDoesNotLoop()throws Exception{
        p.fail=true;enable(true);play();tick(4000);
        assertEquals(1,p.calls);assertFalse(p.playing);
        p.command(p.library.get(0),0,true);tick(500);
        assertTrue(p.ready&&p.playing);
    }
    @Test public void compatibleAlternateKeepsSelectedRecording()throws Exception{
        enable(true);p.fail=true;
        JSONObject row=new JSONObject().put("id",ID).put("duration",148).put("title","Sample").put("artist","Tester");
        p.fromStudio(new JSONObject().put("id",ID).put("queue",new JSONArray().put(row)).put("extra",true)
            .put("key","1234567890abcdef1234567890abcdef").put("play",true));
        for(int i=0;i<40&&!p.ready;i++){Thread.sleep(10);tick(50);}
        assertEquals(1,p.backupCalls);assertTrue(p.ready&&p.playing);assertEquals(ID,p.song.id);
    }
    @Test public void steadyRoomClockUsesMedianAndRejectsSlowSamples()throws Exception{
        long now=p.clock();
        JSONObject stamp=new JSONObject().put("serverTime",120000);
        p.roomAge(stamp,now-60,now);
        p.roomAge(stamp,now-64,now);
        assertEquals(32,p.roomAge(stamp,now-84,now));
        assertEquals(32,p.roomAge(stamp,now-800,now));
    }
    @Test public void rejectAlternateVersions(){
        Music song=new Music(ID,"Pal Pal","AFUSIC & AliSoomroMusic","",148);
        assertTrue(Recording.matches(song,"Afusic - Pal Pal (Official Music Video)","Afusic and AliSoomroMusic",147));
        assertFalse(Recording.matches(song,"Pal Pal (Remix)","Afusic",148));
        assertFalse(Recording.matches(song,"Pal Pal","Afusic",209));
        assertFalse(Recording.matches(song,"Pal Pal","Someone else",148));
    }
    @Test public void reconnectOnlyWhenStillPlaying()throws Exception{
        enable(true);p.fail=true;p.offlineTest=true;play();
        assertTrue(p.playing&&!p.ready);
        p.offlineTest=false;p.fail=false;p.networkState(true);
        for(int i=0;i<40&&!p.ready;i++){Thread.sleep(10);tick(50);}
        assertTrue(p.playing&&p.ready);assertEquals(2,p.calls);
        p.command(p.song,p.position(),false);p.networkState(false);p.networkState(true);
        tick(200);assertFalse(p.playing);
    }
    @Test public void logsRealTimeWithoutSeekOrPause()throws Exception{
        ListeningLog log=new ListeningLog(p);log.read(true);
        Music t=p.library.get(0);log.observe(t,0,0);log.observe(t,5000,5000);
        log.observe(t,40000,5200);log.observe(null,0,8000);
        log.observe(t,40000,20000);log.observe(t,41000,21000);
        JSONObject days=new JSONObject(log.read(false));
        assertEquals(6000,days.getJSONObject(java.time.LocalDate.now().toString()).getJSONObject("0").getLong("ms"));
        assertEquals("{}",log.read(true));
    }
    @After public void tearDown(){p.stopPlayback();p.onDestroy();}
}