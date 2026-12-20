package fm.duet.player;
import static org.junit.Assert.*;
import android.content.ComponentName;
import android.content.Intent;
import android.view.View;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class PlayerTest {
 @Test public void foregroundMediaControlsWhileUiIsClosed(){
   Playback s=Robolectric.buildService(Playback.class).create().get();
        s.engineFactory=()->new SimulatedEngine(45000,1);
   Music song=new Music("au:YZv07","Lofi","sorrydeath","art/0.webp",45);
   s.command(song,0,true);
   Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(300));
   assertTrue(s.ready);assertTrue(s.playing);
   assertNotNull(Shadows.shadowOf(s).getLastForegroundNotification());
   s.onStartCommand(new Intent().setAction("Toggle"),0,1);
   assertFalse(s.playing);
   s.onStartCommand(new Intent().setAction("Toggle"),0,2);
   assertTrue(s.playing);
   s.onStartCommand(new Intent().setAction("Stop"),0,3);
   assertFalse(s.playing);
 }
 @Test public void launchAndNavigate(){
   Playback s=Robolectric.buildService(Playback.class).create().get();
        s.engineFactory=()->new SimulatedEngine(45000,1);
   Shadows.shadowOf(RuntimeEnvironment.getApplication()).setComponentNameAndServiceForBindService(
       new ComponentName(s, Playback.class),s.onBind(new Intent()));
   Studio h=Robolectric.buildActivity(Studio.class).setup().get();
   assertTrue(h.visible);
   assertEquals("Duet FM",h.getApplicationInfo().loadLabel(h.getPackageManager()).toString());
   assertTrue(h.web.getUrl().startsWith(Music.SITE));
   assertEquals("https://duet-fm.pages.dev",Music.SITE);
   assertTrue(Studio.own(android.net.Uri.parse(Music.SITE+"/?room=ABCD23")));
   assertFalse(Studio.own(android.net.Uri.parse(Music.SITE+".example.org/")));
   assertEquals("ABCD23",h.invite(new Intent().setData(android.net.Uri.parse("duetlab://room/ABCD23"))));
   assertEquals("",h.invite(new Intent().setData(android.net.Uri.parse("duetfm://room/ABCD23"))));
 }
}
