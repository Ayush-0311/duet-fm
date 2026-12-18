package fm.duet.player;
import static org.junit.Assert.*;
import android.content.*;
import android.os.Looper;
import org.json.*;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import java.time.Duration;
@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class BackgroundAudioTest {
 @Test public void switchToAudioAndPressHome()throws Exception {
   Playback s=Robolectric.buildService(Playback.class).create().get();
        s.engineFactory=()->new SimulatedEngine(90000,20);
   Shadows.shadowOf(RuntimeEnvironment.getApplication()).setComponentNameAndServiceForBindService(
     new ComponentName(s,Playback.class),s.onBind(new Intent()));
   org.robolectric.android.controller.ActivityController<Studio> lifecycle=Robolectric.buildActivity(Studio.class).setup();
   try {
     String archive="wm:gauhar", audio="au:YZv07";
     JSONObject cmd=new JSONObject().put("play",true).put("key","12345678901234567890123456789012");
     for(String id:new String[]{archive,audio}){
       JSONArray queue=new JSONArray().put(new JSONObject().put("id",id).put("duration",90)).put(new JSONObject().put("id",1));
       s.fromStudio(cmd.put("id",id).put("queue",queue));
       Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(500));
       assertEquals(id,s.song.id);
     }
     assertTrue(s.ready&&s.playing);
     assertEquals("1",s.next(1).id);
     int before=s.position();
     lifecycle.pause().stop();
     assertFalse(lifecycle.get().visible);
     Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(5500));
     assertTrue(s.ready&&s.playing);
     assertTrue(s.position()>=before+5000);
     assertNotNull(Shadows.shadowOf(s).getLastForegroundNotification());
     s.onStartCommand(new Intent().setAction("Toggle"),0,1);
     assertFalse(s.playing);
     lifecycle.restart().start().resume();
     assertFalse(s.playing);
   } finally {s.stopPlayback();s.onDestroy();}
 }
}
