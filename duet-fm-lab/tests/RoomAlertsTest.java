package fm.duet.player;
import android.app.NotificationManager;
import org.json.*;
import org.junit.*;
import static org.junit.Assert.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class RoomAlertsTest {
    Playback service;
    NotificationManager manager;
    @Before public void setup(){
        service=Robolectric.buildService(Playback.class).create().get();
        service.attach(true);service.room="ABCDEF";manager=service.getSystemService(NotificationManager.class);
    }
    JSONObject snapshot(int version,int joined)throws Exception{
        JSONArray members=new JSONArray().put(new JSONObject().put("id","me").put("name","Host"));
        if(joined>0)members.put(new JSONObject().put("id","b").put("name","Asha").put("joined",joined));
        return new JSONObject().put("code","ABCDEF").put("members",members).put("me","me").put("version",version);
    }
    @Test public void neverRepeatHeartbeatsOrReportExistingMembers()throws Exception{
        assertEquals(0,service.members(snapshot(1,1)).length());
        assertEquals(0,service.members(snapshot(2,1)).length());
        assertEquals(0,service.members(snapshot(3,0)).length());
        assertEquals("Asha",service.members(snapshot(4,4)).getString(0));
        assertEquals(0,service.members(snapshot(2,1)).length());
        assertEquals(0,service.members(snapshot(5,4)).length());
    }
    @Test public void backgroundAlertDoesNotRepeatOnResumeAndIsClearedOnLeave()throws Exception{
        Shadows.shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS);
        service.members(snapshot(1,0));
        service.roomAlerts.observe(snapshot(2,2),true);
        assertNotNull(Shadows.shadowOf(manager).getNotification(RoomAlerts.ID));
        assertEquals(0,service.members(snapshot(3,2)).length());
        service.leave();assertNull(Shadows.shadowOf(manager).getNotification(RoomAlerts.ID));
    }
    @Test public void deniedPermissionStillAllowsForegroundAlerts()throws Exception{
        Shadows.shadowOf(RuntimeEnvironment.getApplication()).denyPermissions(android.Manifest.permission.POST_NOTIFICATIONS);
        service.members(snapshot(1,0));service.roomAlerts.observe(snapshot(2,2),true);
        assertNull(Shadows.shadowOf(manager).getNotification(RoomAlerts.ID));
        assertEquals("Asha",service.members(snapshot(4,4)).getString(0));
    }
    int tones;
    private android.media.AudioManager soundOn(){
        Shadows.shadowOf(manager).setNotificationPolicyAccessGranted(true);
        manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL);
        android.media.AudioManager audio=service.getSystemService(android.media.AudioManager.class);
        audio.setRingerMode(android.media.AudioManager.RINGER_MODE_NORMAL);
        service.roomAlerts=new RoomAlerts(service,()->tones++);
        return audio;
    }
    @Test public void oneChimeForNewArrivalsOnly()throws Exception{
        soundOn();
        service.members(snapshot(1,1));service.members(snapshot(2,1));
        assertEquals(0,tones);
        assertTrue(service.roomAlerts.audible());
        service.members(snapshot(3,0));
        JSONObject guests=snapshot(4,4);
        guests.getJSONArray("members").put(new JSONObject().put("id","c").put("name","Ari").put("joined",4));
        assertEquals(2,service.members(guests).length());
        assertEquals(1,tones);
        service.members(guests);service.members(snapshot(2,1));
        assertEquals(1,tones);
        service.members(snapshot(5,0));service.members(snapshot(6,6));
        assertEquals(2,tones);
        service.roomAlerts.observe(snapshot(7,7),true);
        service.members(snapshot(8,7));assertEquals(2,tones);
    }
    @Test public void silentAndDoNotDisturbKeepBannerOnly()throws Exception{
        android.media.AudioManager audio=soundOn();
        service.members(snapshot(1,0));
        audio.setRingerMode(android.media.AudioManager.RINGER_MODE_VIBRATE);
        assertEquals(1,service.members(snapshot(2,2)).length());
        audio.setRingerMode(android.media.AudioManager.RINGER_MODE_NORMAL);
        manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_NONE);
        assertEquals(1,service.members(snapshot(3,3)).length());
        assertEquals(0,tones);
    }
    @Test public void bundledToneIsShortPcm()throws Exception{
        try(java.io.InputStream in=service.getResources().openRawResource(R.raw.room_join)){
            java.nio.ByteBuffer wave=java.nio.ByteBuffer.wrap(in.readAllBytes()).order(java.nio.ByteOrder.LITTLE_ENDIAN);
            assertEquals(44100,wave.getInt(24));assertEquals(1,wave.getShort(22));assertEquals(16,wave.getShort(34));
            assertEquals(320,wave.getInt(40)*1000/88200);
            int peak=0;
            for(int i=44;i<wave.capacity();i+=2)peak=Math.max(peak,Math.abs(wave.getShort(i)));
            assertTrue(peak>10000&&peak<31000);
        }
    }
    @After public void end(){service.leave();service.onDestroy();}
}