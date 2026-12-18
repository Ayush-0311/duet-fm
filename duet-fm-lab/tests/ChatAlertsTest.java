package fm.duet.player;
import android.app.*;
import android.content.Intent;
import android.media.AudioManager;
import org.json.*;
import org.junit.*;
import static org.junit.Assert.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class ChatAlertsTest {
    Playback p;
    NotificationManager manager;
    int sounds;
    @Before public void start()throws Exception{
        p=Robolectric.buildService(Playback.class).create().get();
        p.attach(true);p.engineFactory=()->new SimulatedEngine(62000,20);
        manager=p.getSystemService(NotificationManager.class);
        Shadows.shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS);
        Shadows.shadowOf(manager).setNotificationPolicyAccessGranted(true);
        manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL);
        p.getSystemService(AudioManager.class).setRingerMode(AudioManager.RINGER_MODE_NORMAL);
        p.chatAlerts=new ChatAlerts(p,()->sounds++);
        connect(true);
    }
    void connect(boolean chat)throws Exception{
        p.fromStudio(new JSONObject().put("room","ABCDEF").put("id",0).put("play",false)
            .put("queue",new JSONArray().put(new JSONObject().put("id",0)))
            .put("key","1234567890abcdef1234567890abcdef").put("chatKey",chat?"H".repeat(43):""));
    }
    @After public void end(){p.leave();p.stopPlayback();p.onDestroy();}
    JSONObject state(int version,String... senders)throws Exception{
        JSONArray chat=new JSONArray();
        for(int i=0;i<senders.length;i++)chat.put(new JSONObject().put("id",senders[i]).put("seq",i+1)
            .put("text","private content").put("name","hidden guest"));
        return new JSONObject().put("code","ABCDEF").put("me","self").put("version",version)
          .put("members",new JSONArray().put(new JSONObject().put("id","self").put("joined",1)))
          .put("chat",chat).put("privateChat",1);
    }
    Notification note(){return Shadows.shadowOf(manager).getNotification(ChatAlerts.ID);}
    @Test public void foregroundBatchOwnEchoAndChatVisible()throws Exception{
        assertEquals(0,p.roomEvents(state(1,"a")).getInt("fresh"));
        assertEquals(0,p.roomEvents(state(2,"a","self")).getInt("unread"));
        JSONObject r=state(3,"a","self","b","c");
        assertEquals(2,p.roomEvents(r).getInt("unread"));assertEquals(1,sounds);
        assertEquals(0,p.roomEvents(r).getInt("fresh"));assertNull(note());
        assertEquals(0,p.roomEvents(state(4,"a","self","b","c","b").put("chatVisible",true)).getInt("unread"));
        assertEquals(1,sounds);
    }
    @Test public void lockedOneNotificationCountOnlyTapAndRead()throws Exception{
        p.roomEvents(state(1));p.foreground=false;
        assertEquals(1,p.observeChat(state(2,"a")));
        assertEquals("1 new message",note().extras.getString(Notification.EXTRA_TEXT));
        JSONObject incoming=state(3,"a","self","a","b");
        assertEquals(2,p.observeChat(incoming));
        Notification n=note();assertEquals(3,n.number);assertEquals(0,sounds);
        assertEquals(ChatAlerts.CHANNEL,n.getChannelId());
        assertEquals("3 new messages",n.extras.getString(Notification.EXTRA_TEXT));
        assertFalse(n.extras.toString().contains("hidden guest"));
        assertFalse(n.extras.toString().contains("private content"));
        assertFalse(n.extras.toString().contains("ABCDEF"));
        Intent tap=Shadows.shadowOf(n.contentIntent).getSavedIntent();
        assertEquals(ChatAlerts.OPEN,tap.getAction());assertEquals(Studio.class.getName(),tap.getComponent().getClassName());
        assertNull(tap.getData());assertNull(tap.getExtras());
        p.chatAlerts.read("ABCDEF",4);assertNotNull(note());
        p.foreground=true;
        assertEquals(0,p.roomEvents(incoming).getInt("fresh"));assertEquals(0,sounds);
        p.chatAlerts.read("ABCDEF",1);assertNotNull(note());
        p.chatAlerts.read("ABCDEF",4);assertNull(note());assertEquals(0,p.chatAlerts.unread());
    }
    @Test public void codeOnlyOrOtherRoomDoesNotNotify()throws Exception{
        connect(false);p.foreground=false;
        p.observeChat(state(1));p.observeChat(state(2,"a"));
        assertEquals(0,p.chatAlerts.unread());assertNull(note());
        p.foreground=true;connect(true);p.roomEvents(state(3,"a"));
        p.foreground=false;p.observeChat(state(4,"a","b").put("code","XYZABC"));assertNull(note());
    }
    @Test public void leaveClearsAndRejoinIgnoresHistory()throws Exception{
        p.roomEvents(state(1));p.foreground=false;p.observeChat(state(2,"a"));assertNotNull(note());
        p.leave();assertNull(note());assertEquals(0,p.chatAlerts.unread());
        p.foreground=true;connect(true);
        assertEquals(0,p.roomEvents(state(3,"a")).getInt("unread"));assertEquals(0,sounds);
    }
    @Test public void mutedOrDeniedKeepsUnread()throws Exception{
        p.roomEvents(state(1));manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_NONE);
        p.roomEvents(state(2,"a"));assertEquals(0,sounds);
        Shadows.shadowOf(RuntimeEnvironment.getApplication()).denyPermissions(android.Manifest.permission.POST_NOTIFICATIONS);
        p.foreground=false;p.observeChat(state(3,"a","a"));assertNull(note());
        assertEquals(2,p.chatAlerts.unread());
    }
    @Test public void messageChannelHasShortDistinctSound()throws Exception{
        assertTrue(manager.getNotificationChannel(ChatAlerts.CHANNEL).getSound().toString().endsWith("/raw/chat_message"));
        try(java.io.InputStream stream=p.getResources().openRawResource(R.raw.chat_message)){
            java.nio.ByteBuffer wav=java.nio.ByteBuffer.wrap(stream.readAllBytes()).order(java.nio.ByteOrder.LITTLE_ENDIAN);
            assertEquals(200,wav.getInt(40)*1000/88200);
            int peak=0;
            for(int i=44;i<wav.capacity();i+=2)peak=Math.max(peak,Math.abs(wav.getShort(i)));
            assertTrue(peak>8000&&peak<31000);
        }
    }
}