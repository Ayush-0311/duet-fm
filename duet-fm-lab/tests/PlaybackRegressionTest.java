package fm.duet.player;
import static org.junit.Assert.*;
import android.os.Looper;
import android.content.Intent;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import java.time.Duration;
@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class PlaybackRegressionTest {
 Playback p;
 void tick(int ms){Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms));}
 @Before public void prepare(){
   p=Robolectric.buildService(Playback.class).create().get();
        p.engineFactory=()->new SimulatedEngine(62000,20);p.attach(true);
 }
 @Test public void filmQueueSurvivesLockAndRestoresPastFifty()throws Exception{
   assertTrue(Music.films.size()>1000);
   JSONArray rows=new JSONArray();
   for(String key:Music.films.keySet())rows.put(new JSONObject().put("id",key));
   String selected=rows.getJSONObject(120).getString("id");
   JSONObject request=new JSONObject().put("id",selected).put("queue",rows).put("extra",true)
     .put("key","1234567890abcdef1234567890abcdef").put("room","").put("play",false);
   p.fromStudio(request);
   assertEquals(selected,p.song.id);
   assertEquals(Music.films.get(selected).title,p.song.title);
   assertEquals(rows.getJSONObject(121).getString("id"),p.next(1).id);
   assertEquals(rows.getJSONObject(119).getString("id"),p.next(-1).id);
   p.attach(false);tick(200);p.attach(true);
   assertEquals(rows.length(),p.queue.size());
 }
 @After public void release(){p.stopPlayback();p.onDestroy();}
 @Test public void lockScreenClockIgnoresLongPollAndSlowerResponse()throws Exception{
   long now=p.clock();
   JSONObject snapshot=new JSONObject().put("serverTime",100000).put("processingMs",4500);
   assertEquals(32,p.roomAge(snapshot,now-4564,now));
   snapshot.put("serverTime",99900).put("processingMs",0);
   assertEquals(132,p.roomAge(snapshot,now-800,now));
 }
 @Test public void correctsTwoTenthsWhilePlayingAndPausesTogether()throws Exception{
   JSONObject d=new JSONObject().put("id",0).put("queue",new JSONArray().put(new JSONObject().put("id",0)))
    .put("key","1234567890abcdef1234567890abcdef").put("room","ABCDEF").put("revision",1)
    .put("position",1).put("play",true);
   p.fromStudio(d);tick(500);
   assertTrue(p.ready&&p.playing);
   int target=p.position()+210;
   p.fromStudio(d.put("position",target/1000d));tick(100);
   assertEquals(target+100,p.position(),30);
   p.fromStudio(d.put("revision",2).put("play",false).put("position",1.65));tick(750);
   assertFalse(p.playing);assertEquals(1650,p.position(),30);
 }
 @Test public void roomCannotEnableOptionalSource() throws Exception{
   JSONObject row=new JSONObject().put("id","js:aRZbUYD7").put("duration",262).put("extra",true);
   p.fromStudio(new JSONObject().put("id",row.getString("id")).put("play",true)
       .put("queue",new JSONArray().put(row)).put("room","ABCDEF").put("key","12345678901234567890123456789012"));
   tick(200);
   assertTrue(p.song.extra());assertFalse(p.extraEnabled);assertFalse(p.playing);assertFalse(p.ready);
   assertNull(Music.fromRow(new JSONObject().put("id","js:../../../other"),p.library));
 }
 private JSONObject solo(int fade)throws Exception{
   return new JSONObject().put("id",0).put("queue",new JSONArray().put(new JSONObject().put("id",0)).put(new JSONObject().put("id",1)))
    .put("key","1234567890abcdef1234567890abcdef").put("fade",fade).put("position",59).put("play",true);
 }
 @Test public void crossfadeHandsOffOnceAndPauses()throws Exception{
   p.fromStudio(solo(2));tick(3600);
   assertEquals("1",p.song.id);assertTrue(p.playing&&p.ready);
   assertTrue(p.position()>1500);
   p.toggle();int now=p.position();tick(400);
   assertFalse(p.playing);assertEquals(now,p.position());
 }
 @Test public void enteringRoomCancelsSoloFade()throws Exception{
   p.fromStudio(solo(4));tick(400);
   p.fromStudio(solo(4).put("room","ABCDEF").put("revision",1).put("play",false).put("position",3));
   tick(4100);assertEquals("0",p.song.id);assertFalse(p.playing);assertEquals(3000,p.position(),30);
 }
 @Test public void nativeUsesOnlyApprovedTransientStreamAndOmitsItFromSnapshots()throws Exception{
   assertFalse(Music.validAudio("https://aac.saavncdn.com.example.org/file"));
   assertFalse(Music.validAudio("http://aac.saavncdn.com/file"));
   assertFalse(Music.validAudio("https://a@aac.saavncdn.com/file"));
   String id="js:abcde123";
   String url="https://aac.saavncdn.com/sample.m4a";
   assertTrue(Music.validAudio(url));
   JSONObject req=solo(-1).put("id",id).put("position",0).put("extra",true)
     .put("queue",new JSONArray().put(new JSONObject().put("id",id)))
     .put("localAudio",new JSONObject().put(id,new JSONArray().put(url)));
   p.fromStudio(req);tick(200);
   assertTrue(p.ready&&p.playing);assertFalse(p.restore().contains("saavncdn"));
 }
 @Test public void singleSongNextNeverStartsAnotherPlaylist(){
   p.select(p.library.get(4),java.util.Collections.singletonList(p.library.get(4)));tick(100);
   p.onStartCommand(new Intent().setAction("Next"),0,1);tick(100);
   assertEquals("4",p.song.id);
 }
 @Test public void hostOnlyBlocksListenerNotificationResume()throws Exception{
   p.fromStudio(new JSONObject().put("id",0).put("queue",new JSONArray().put(new JSONObject().put("id",0)))
    .put("key","1234567890abcdef1234567890abcdef").put("room","ABCDEF").put("revision",1)
    .put("hostOnly",true).put("play",false));tick(100);
   p.onStartCommand(new Intent().setAction("Toggle"),0,1);tick(100);
   assertFalse(p.playing);
 }
 @Test public void explicitStopCancelsSleepTimer(){
   p.command(p.song,0,true);p.until=System.currentTimeMillis()+30000;
   p.onStartCommand(new Intent().setAction("Stop"),0,1);
   assertEquals(0,p.until);
 }
 @Test public void sameFileRoomWaitsForLocalCopyAndRestoresOnlySelectedFiles()throws Exception{
   String id="local:"+new String(new char[64]).replace((char)0,'a');
   JSONArray rows=new JSONArray().put(new JSONObject().put("id",id).put("title","Same song").put("duration",62));
   JSONObject cmd=new JSONObject().put("id",id).put("local",true).put("room","ABCDEF").put("revision",1)
      .put("play",true).put("position",8).put("queue",rows).put("key","12345678901234567890123456789012");
   p.fromStudio(cmd);tick(200);
   assertFalse(p.playing);assertEquals(0,new JSONObject(p.restore()).getJSONArray("availableFiles").length());
   p.deviceFiles.put(id,android.net.Uri.parse("content://test.provider/audio/123"));
   p.fromStudio(cmd);tick(400);
   assertTrue(p.playing&&p.ready);assertTrue(p.position()>=8000);
   assertEquals(id,new JSONObject(p.restore()).getJSONArray("availableFiles").getString(0));
   p.fromStudio(cmd.put("play",false).put("revision",2));tick(100);assertFalse(p.playing);
 }
 @Test public void deviceFileRemainsInBackgroundAndRestores()throws Exception{
   String id="local:test";
   p.deviceFiles.put(id,android.net.Uri.parse("content://test.provider/audio/123"));
   JSONArray rows=new JSONArray().put(new JSONObject().put("id",id).put("title","Test song").put("duration",62));
   JSONObject command=new JSONObject().put("id",id).put("local",true).put("play",true).put("queue",rows)
     .put("key","12345678901234567890123456789012");
   p.fromStudio(command);tick(300);
   assertTrue(p.ready&&p.playing);
   p.attach(false);tick(2500);
   JSONObject state=new JSONObject(p.restore());
   assertEquals(id,state.getString("track"));assertTrue(state.getDouble("position")>=2.5);
   assertFalse(state.toString().contains("content://"));
   assertEquals("Test song",state.getJSONArray("queue").getJSONObject(0).getString("title"));
   p.stopPlayback();assertEquals("",p.restore());
 }
}
