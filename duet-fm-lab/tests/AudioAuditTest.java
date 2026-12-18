package fm.duet.player;

import android.os.Looper;
import org.json.*;
import org.junit.*;
import static org.junit.Assert.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import java.time.Duration;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class AudioAuditTest {
    Playback service;
    @Before public void start(){
        service=Robolectric.buildService(Playback.class).create().get();
        service.engineFactory=()->new SimulatedEngine(62000,20);service.attach(true);
    }
    @After public void end(){service.stopPlayback();service.onDestroy();}
    void tick(int ms){Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms));}
    JSONObject command()throws Exception{
        return new JSONObject().put("id",0).put("queue",new JSONArray().put(new JSONObject().put("id",0)))
            .put("key","1234567890abcdef1234567890abcdef").put("room","ABCDEF").put("revision",4).put("play",true).put("position",3);
    }
    @Test public void ignoresJitterAndUsesSmallBoundedRate(){
        RoomTiming t=new RoomTiming();
        assertEquals(1f,t.speed(60),0);
        assertFalse(t.jump(60,2000,true));
        assertEquals(1.018f,t.speed(60),.00001);
        assertEquals(1f,t.speed(-50),0);
        assertFalse(t.jump(-50,2300,true));
        assertEquals(.982f,t.speed(-50),.00001);
        assertEquals(1f,t.speed(-10),0);
        assertTrue(t.jump(195,3000,true));t.sought(3000);
        assertFalse(t.jump(-195,3300,true));
        assertTrue(t.jump(-195,5400,true));
    }
    @Test public void correctsSmallOffsetsWithoutSeeking(){
        for(int initial:new int[]{-120,-75,-32,32,75,120}){
            RoomTiming t=new RoomTiming();double delta=initial;
            for(int now=0;now<=8500;now+=240){
                int gap=(int)Math.round(delta);float rate=t.speed(gap);
                assertFalse(t.jump(gap,now,true));delta-=(rate-1)*240;
            }
            assertTrue("Residual "+delta,Math.abs(delta)<19);
        }
    }
    @Test public void sharedTrackDoesNotRewindOnStaleStudioUpdate()throws Exception{
        JSONObject d=command();service.fromStudio(d);tick(450);
        int start=service.position();
        service.fromStudio(d.put("revision",3).put("play",false).put("position",0));tick(250);
        assertTrue(service.playing);assertTrue(service.position()>=start+200);
        assertEquals(4,service.revision);
    }
    @Test public void explicitSeekPauseAndResumeTakePrecedenceOverAlignment()throws Exception{
        JSONObject d=command();service.fromStudio(d);tick(400);
        service.fromStudio(d.put("manual",true).put("position",12));tick(200);
        assertEquals(12200,service.position(),35);
        service.fromStudio(d.put("play",false).put("position",12.2));tick(400);
        service.align(new JSONObject().put("room","ABCDEF").put("id",0).put("revision",4).put("ms",500));
        tick(400);assertFalse(service.playing);assertEquals(12200,service.position(),35);
        service.fromStudio(d.put("play",true).put("revision",5));tick(400);
        assertTrue(service.playing);assertEquals(12600,service.position(),35);
    }
    @Test public void noJumpForA60msDrift()throws Exception{
        JSONObject d=command();service.fromStudio(d);tick(500);int pos=service.position();
        service.fromStudio(d.put("position",(pos-60)/1000.0));tick(15);
        assertEquals(pos+15,service.position(),10);
    }
    @Test public void harmlessQueueEditDoesNotSeek()throws Exception{
        JSONObject d=command();service.fromStudio(d);tick(500);
        int pos=service.position();
        service.fromStudio(d.put("revision",5).put("position",(pos+90)/1000.0));tick(25);
        assertEquals(pos+25,service.position(),12);
    }
    @Test public void periodicAnchorCorrectsLagButRejectsOtherRooms()throws Exception{
        service.fromStudio(command());tick(400);
        int target=service.position()+210;
        JSONObject update=new JSONObject().put("room","ABCDEF").put("id",0).put("revision",4)
            .put("ms",target).put("sentAt",System.currentTimeMillis());
        service.align(update);tick(120);
        assertEquals(target+120,service.position(),30);
        service.align(update.put("room","ZZZZZZ").put("ms",23000));tick(120);
        assertEquals(target+240,service.position(),30);
    }
    @Test public void privateRoomKeysAreForLocalRestoreOnly()throws Exception{
        String secret="A".repeat(43);
        JSONObject input=command().put("chatKey",secret);
        service.fromStudio(input);tick(200);
        JSONObject local=new JSONObject(service.restore());
        assertEquals(secret,local.getString("chatKey"));
        assertEquals(input.getString("key"),local.getString("sessionKey"));
        var snapshot=Playback.class.getDeclaredMethod("snapshot",String.class);
        snapshot.setAccessible(true);
        for(String action:new String[]{"create","set","advance"}){
            String network=snapshot.invoke(service,action).toString();
            assertFalse(network.contains(secret));assertFalse(network.contains(input.getString("key")));
        }
        service.fromStudio(input.put("room","").put("play",false));
        assertFalse(service.restore().contains(secret));
    }
    @Test public void statsOffByDefaultAndNeverPersisted()throws Exception{
        service.fromStudio(command());tick(6500);
        assertEquals("{}",service.statistics(false));
        service.history(true);tick(6500);
        assertTrue(new JSONObject(service.statistics(false)).keys().hasNext());
        assertTrue(service.getSharedPreferences("listening",0).getAll().isEmpty());
        service.history(false);assertEquals("{}",service.statistics(false));
    }
    @Test public void everyOfflineTrackHasFlacHeader()throws Exception{
        assertEquals(6,service.library.size());
        for(Music song:service.library){
            try(var file=service.getAssets().open(Playback.originalAsset(song))){
                assertArrayEquals(new byte[]{102,76,97,67},file.readNBytes(4));
            }
        }
    }
    @Test public void progressiveQualityStepsAndEqHeadroom(){
        for(int i=0;i<3;i++)assertEquals(new String[]{"320kbps","160kbps","96kbps"}[i],Music.qualityOrder(Music.retryQuality("High",i))[0]);
        assertEquals("96kbps",Music.qualityOrder("Saver")[0]);
        assertEquals("320kbps",Music.qualityOrder(Music.retryQuality("Auto",1))[0]);
        assertEquals(1f,Playback.headroom("Flat",0),0);
        assertTrue(Playback.headroom("Warm",6)<.4f);
        for(String tone:new String[]{"Flat","Warm","Bright","Vocal"})for(int hz:new int[]{60,500,1500,4000,8000})
            assertTrue(Playback.headroom(tone,6)*Math.pow(10,Playback.gain(tone,6,hz)/20d)<=1.0001);
    }
}