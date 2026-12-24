package fm.duet.player;

import static org.junit.Assert.*;
import android.media.AudioDeviceInfo;
import android.net.Uri;
import android.os.Looper;
import androidx.media3.common.Format;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class EngineTest {
    Playback p;
    SimulatedEngine decoder;
    @Before public void setup(){
        p=Robolectric.buildService(Playback.class).create().get();p.attach(true);
        p.engineFactory=()->decoder=new SimulatedEngine(62000,20);
    }
    @After public void destroy(){p.stopPlayback();p.onDestroy();}
    void tick(int ms){Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms));}
    @Test public void homeKeepsPlayingButRemovingTaskReleasesEvenDuringPreparation()throws Exception{
        p.fromStudio(request());tick(120);
        p.attach(false);tick(100);
        assertTrue(p.playing&&decoder.isPlaying());
        p.onTaskRemoved(new android.content.Intent());tick(500);
        assertTrue(decoder.released);assertFalse(p.playing);assertFalse(p.ready);
        assertTrue(p.stopped);assertEquals("",p.restore());
        assertTrue(Shadows.shadowOf(p).isForegroundStopped());
        p.attach(true);p.fromStudio(request());
        SimulatedEngine preparing=decoder;
        p.onTaskRemoved(null);tick(1500);
        assertTrue(preparing.released);assertFalse(p.playing);assertEquals("",p.restore());
    }
    @Test public void taskRemovalClearsRoomAndPendingScheduledStart()throws Exception{
        p.fromStudio(request().put("room","ABCDEF").put("revision",1).put("waitMs",1200));
        tick(100);p.identity=""; // No outgoing leave request in this local test.
        p.onTaskRemoved(null);tick(2100);
        assertTrue(decoder.released);assertFalse(p.playing);assertEquals("",p.room);
        assertEquals("",p.restore());
    }
    public static class BackgroundGuest extends Playback {
        final java.util.concurrent.BlockingQueue<JSONObject> updates=new java.util.concurrent.LinkedBlockingQueue<>();
        @Override JSONObject exchange(String url,JSONObject body,String key)throws Exception{
            JSONObject next=updates.poll(2,java.util.concurrent.TimeUnit.SECONDS);
            if(next==null)throw new java.io.IOException();
            return next;
        }
    }
    @Test public void lockedGuestGetsNewTitleThenCorrectedArtistWithoutReload()throws Exception{
        BackgroundGuest guest=Robolectric.buildService(BackgroundGuest.class).create().get();
        guest.attach(true);
        guest.engineFactory=()->decoder=new SimulatedEngine(62000,20);
        try{
            guest.fromStudio(request().put("room","ABCDEF").put("revision",1));tick(100);
            guest.identity=""; // keep the heartbeat and leave offline
            JSONObject row=new JSONObject().put("id","au:XYZ098").put("title","First Test").put("duration",62);
            JSONObject reply=new JSONObject().put("roomProtocol",2).put("code","ABCDEF").put("track","au:XYZ098")
                .put("playing",true).put("revision",2).put("serverTime",100000).put("position",0)
                .put("queue",new JSONArray().put(row));
            guest.updates.add(new JSONObject(reply.toString()));
            guest.attach(false);
            for(int i=0;i<100&&!guest.song.title.equals("First Test");i++){Thread.sleep(10);tick(10);}
            tick(100);
            assertEquals("First Test",Shadows.shadowOf(guest).getLastForegroundNotification().extras.getString(android.app.Notification.EXTRA_TITLE));
            SimulatedEngine original=decoder;
            row.put("artist","Second Test");guest.updates.add(reply.put("version",2));
            for(int i=0;i<100&&!guest.song.artist.equals("Second Test");i++){Thread.sleep(10);tick(10);}
            assertEquals("Second Test",Shadows.shadowOf(guest).getLastForegroundNotification().extras.getString(android.app.Notification.EXTRA_TEXT));
            assertSame(original,decoder);
            guest.onTaskRemoved(null);guest.updates.offer(reply);
            tick(500);assertTrue(original.released);assertFalse(guest.playing);
        }finally{guest.stopPlayback();guest.onDestroy();}
    }
    @Test public void guestNotificationFollowsRoomAndLateMetadataWithoutRestart()throws Exception{
        JSONObject request=request().put("room","ABCDEF").put("revision",1);
        p.fromStudio(request);tick(150);
        p.fromStudio(request.put("id",1).put("revision",2));tick(150);
        android.app.Notification note=Shadows.shadowOf(p).getLastForegroundNotification();
        assertEquals(p.library.get(1).title,note.extras.getString(android.app.Notification.EXTRA_TITLE));
        assertEquals("Duet FM Originals",note.extras.getString(android.app.Notification.EXTRA_TEXT));
        assertEquals(android.app.Notification.CATEGORY_TRANSPORT,note.category);
        assertTrue(note.extras.containsKey(android.app.Notification.EXTRA_MEDIA_SESSION));
        SimulatedEngine engine=decoder;
        int seeks=decoder.seeks;
        p.song=new Music("au:ABCDEF","Room track","Duet FM","art/0.webp",62);
        p.queue=java.util.Collections.singletonList(p.song);
        JSONObject info=new JSONObject().put("id",p.song.id).put("title","Guest test").put("artist","Room artist");
        p.refreshMetadata(info);
        p.refreshMetadata(info.put("id","au:STALE1").put("title","Previous song"));
        note=Shadows.shadowOf(p).getLastForegroundNotification();
        assertEquals("Guest test",note.extras.getString(android.app.Notification.EXTRA_TITLE));
        assertEquals("Room artist",note.extras.getString(android.app.Notification.EXTRA_TEXT));
        assertEquals("Guest test",p.queue.get(0).title);
        assertSame(engine,decoder);assertEquals(seeks,decoder.seeks);assertTrue(decoder.isPlaying());
        p.identity="";
    }
    JSONObject request()throws Exception{
        return new JSONObject().put("id",0).put("play",true).put("position",0).put("volume",.8)
            .put("queue",new JSONArray().put(new JSONObject().put("id",0)).put(new JSONObject().put("id",1)))
            .put("key","1234567890abcdef1234567890abcdef");
    }
    @Test public void realServiceLoadsPausesAndChangesBundledSongs()throws Exception{
        p.engineFactory=()->new Media3Engine(p);
        JSONObject d=request();
        for(int id=0;id<2;id++){
            p.fromStudio(d.put("id",id).put("play",true).put("position",0));
            for(int n=0;n<180&&p.playing&&!p.ready;n++){tick(30);Thread.sleep(20);}
            assertTrue(p.ready&&p.playing);
            assertTrue(p.outputLabel(),p.outputLabel().contains("FLAC"));
            assertEquals(""+id,p.song.id);
            p.fromStudio(d.put("play",false).put("manual",true).put("position",8.5));
            tick(200);assertFalse(p.playing);assertEquals(8500,p.position(),80);
        }
    }
    @Test public void httpRetriesTemporaryFailureAndBuffersAudio()throws Exception{
        byte[] data;
        try(java.io.InputStream input=p.getAssets().open("audio/0.flac")){data=input.readAllBytes();}
        java.util.concurrent.atomic.AtomicInteger count=new java.util.concurrent.atomic.AtomicInteger();
        java.net.ServerSocket server=new java.net.ServerSocket(0,4,java.net.InetAddress.getByName("127.0.0.1"));
        Thread worker=new Thread(()->{
            while(!server.isClosed())try(java.net.Socket client=server.accept()){
                client.setSoTimeout(3000);
                java.io.BufferedReader in=new java.io.BufferedReader(new java.io.InputStreamReader(client.getInputStream()));
                for(String line;(line=in.readLine())!=null&&!line.isEmpty();){}
                boolean first=count.incrementAndGet()==1;
                String headers="HTTP/1.1 "+(first?"503 Service Unavailable":"200 OK")+"\r\nContent-Type: audio/flac\r\nContent-Length: "+(first?0:data.length)+"\r\nConnection: close\r\n\r\n";
                java.io.OutputStream out=client.getOutputStream();
                out.write(headers.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                if(!first)out.write(data);
            }catch(java.io.IOException closed){if(server.isClosed())return;}
        });
        worker.setDaemon(true);
        Media3Engine real=new Media3Engine(p);
        AtomicBoolean prepared=new AtomicBoolean(),error=new AtomicBoolean();
        try{
            worker.start();
            real.prepared=m->prepared.set(true);real.failed=m->error.set(true);
            real.prepare(Uri.parse("http://127.0.0.1:"+server.getLocalPort()+"/test.flac"));
            for(int n=0;n<250&&!error.get()&&(!prepared.get()||real.bufferedMs()<20000);n++){tick(50);Thread.sleep(20);}
            assertFalse("temporary outage should be retried",error.get());
            assertTrue("retry request",count.get()>=2);assertTrue(prepared.get());
            assertTrue("streaming buffer "+real.bufferedMs(),real.bufferedMs()>=20000);
            assertEquals(0,real.getCurrentPosition());
        }finally{real.release();server.close();worker.join(1000);}
    }
    @Test public void exoPlaysBundledAudio()throws Exception{
        Media3Engine real=new Media3Engine(p);
        AtomicBoolean prepared=new AtomicBoolean(),error=new AtomicBoolean();
        try{
            real.prepared=m->{prepared.set(true);m.start();};real.failed=m->error.set(true);
            real.prepare(Uri.parse("asset:///audio/0.flac"));
            for(int n=0;n<160&&!error.get()&&!prepared.get();n++){tick(30);Thread.sleep(20);}
            assertFalse("Media3 decoder error",error.get());
            assertTrue("FLAC should reach READY",prepared.get());
            assertTrue(real.getDuration()>60000);
            real.pause();real.seekTo(4200);tick(100);
            assertEquals(4200,real.getCurrentPosition(),100);
            real.setSpeed(1.01f);real.setVolume(.8f);
        }finally{real.release();}
    }
    @Test public void clearPresetKeepsHeadroom(){
        assertEquals(-1,Playback.gain("Clear",0,250));
        assertEquals(2,Playback.gain("Clear",0,2000));
        assertEquals(0,Playback.gain("Clear",0,8000));
        assertTrue(Playback.headroom("Clear",0)<1f);
        assertTrue(Playback.headroom("Clear",6)<Playback.headroom("Clear",0));
    }
    @Test public void qualityLabelsUseReportedMetadata(){
        assertEquals("",Media3Engine.label(null));
        assertEquals("AAC · 160 kbps",Media3Engine.label(new Format.Builder().setSampleMimeType("audio/mp4a-latm").setAverageBitrate(160000).build()));
        assertEquals("FLAC · 44.1 kHz",Media3Engine.label(new Format.Builder().setSampleMimeType("audio/flac").setSampleRate(44100).build()));
        assertEquals("MP3",Media3Engine.label(new Format.Builder().setSampleMimeType("audio/mpeg").build()));
        assertTrue(Media3Engine.isBluetooth(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP));
        assertTrue(Media3Engine.isBluetooth(AudioDeviceInfo.TYPE_BLE_HEADSET));
        assertFalse(Media3Engine.isBluetooth(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER));
    }
    @Test public void soloRebufferAndChangingSettingsCannotJump()throws Exception{
        JSONObject d=request();p.fromStudio(d);tick(5000);
        int pos=p.position();decoder.stall(true);tick(5000);
        assertEquals(pos,p.position());assertFalse(p.advancing());
        p.fromStudio(d.put("volume",.3).put("position",9.2));assertEquals(pos,p.position());
        decoder.stall(false);tick(3000);assertEquals(pos+3000,p.position(),10);
        assertEquals(0,decoder.seeks);assertEquals(.3f,decoder.gain,.001f);
    }
    @Test public void retryRetainsActualPositionAndIgnoresRetiredDecoder()throws Exception{
        String id="js:aRZbUYD7",url="https://aac.saavncdn.com/";
        JSONObject d=request().put("id",id).put("extra",true)
            .put("queue",new JSONArray().put(new JSONObject().put("id",id).put("duration",62)))
            .put("localAudio",new JSONObject().put(id,new JSONArray().put(url+"hi.m4a").put(url+"low.m4a")));
        p.fromStudio(d);tick(16400);int pos=p.position();SimulatedEngine old=decoder;
        old.failed.accept(old);tick(500);
        assertNotSame(old,decoder);assertTrue(p.ready&&p.playing);assertEquals(pos+480,p.position(),30);
        old.failed.accept(old);old.completed.accept(old);tick(300);
        assertEquals(pos+780,p.position(),30);
    }
    @Test public void creatingRoomDuringPlaybackPreservesHostAudio()throws Exception{
        JSONObject d=request();
        p.fromStudio(d);tick(3200);
        int before=decoder.seeks;
        p.fromStudio(d.put("room","ABCDEF").put("host",true).put("revision",1).put("position",2.96));
        tick(9000);
        assertEquals(before,decoder.seeks);
        assertEquals(11960,p.position(),40);
    }
    @Test public void scheduledStartSurvivesSlowDecoderAndEarlierRelease()throws Exception{
        Playback other=Robolectric.buildService(Playback.class).create().get();other.attach(true);
        other.engineFactory=()->new SimulatedEngine(62000,700);
        try{
            JSONObject d=request().put("room","ABCDEF").put("revision",2).put("waitMs",4800);
            p.fromStudio(d);other.fromStudio(d);tick(1000);
            assertTrue(p.ready&&other.ready);
            p.fromStudio(d.put("waitMs",1350));tick(240);
            other.fromStudio(d.put("waitMs",1110));tick(1100);
            assertFalse(p.advancing()||other.advancing());
            tick(2010);
            assertTrue(p.advancing()&&other.advancing());
            assertEquals(2000,p.position(),10);assertEquals(p.position(),other.position(),10);
            assertEquals(0,decoder.seeks);
        }finally{other.stopPlayback();other.onDestroy();}
    }
    @Test public void stoppingLegacyRoomTransfersOnlyPlaybackAndLeaves()throws Exception{
        java.util.ArrayList<String> sent=new java.util.ArrayList<>();
        Playback.RoomPost post=d->{
            assertEquals("ABCDEF",d.getString("code"));
            if("controls".equals(d.optString("op")))assertFalse(d.getBoolean("value"));
            sent.add(d.optString("op",d.optString("action")));
            return new JSONObject();
        };
        Playback.departRoom(post,"ABCDEF",4,false,true,true);
        assertEquals("[controls, ready, leave]",sent.toString());sent.clear();
        Playback.departRoom(post,"ABCDEF",5,true,true,true);
        assertEquals("[leave]",sent.toString());sent.clear();
        Playback.departRoom(post,"ABCDEF",6,false,false,false);
        assertEquals("[leave]",sent.toString());
    }
    @Test public void failedLegacyHandoffStillLeavesAndHandlesInFlightSong(){
        java.util.ArrayList<String> sent=new java.util.ArrayList<>();
        Playback.departRoom(d->{
            sent.add(d.optString("op",d.optString("action")));
            if("controls".equals(d.optString("op")))throw new java.io.IOException();
            if("ready".equals(d.optString("action")))assertEquals(8,d.getInt("revision"));
            return new JSONObject().put("needReady",true).put("revision",8);
        },"ABCDEF",7,false,true,false);
        assertEquals("[controls, leave, ready]",sent.toString());
    }
    @Test public void pauseCancelsPendingStart()throws Exception{
        JSONObject d=request().put("room","ABCDEF").put("revision",2).put("waitMs",1700);
        p.fromStudio(d);tick(400);
        p.fromStudio(d.put("play",false).put("revision",3).put("waitMs",0));tick(4000);
        assertFalse(p.advancing()||decoder.running);assertEquals(0,p.position());
    }
    @Test public void decoderRecoveryDoesNotRepeatAfterBluetoothDisconnect()throws Exception{
        p.engineFactory=()->decoder=new SimulatedEngine(62000,20){
            @Override void seekTo(int value){
                super.seekTo(value);stall(true);
                new android.os.Handler(Looper.getMainLooper()).postDelayed(()->stall(false),400);
            }
        };
        p.fromStudio(request().put("room","ABCDEF").put("revision",1));decoder.bt=true;
        tick(1500);decoder.stall(true);tick(1900);decoder.stall(false);tick(1500);
        assertEquals(1,decoder.seeks);decoder.bt=false;tick(11000);
        assertEquals(1,decoder.seeks);assertTrue(p.advancing());
        assertEquals(15900,p.position(),50);
    }
    @Test public void replacementWhilePrimingCancelsOldStart()throws Exception{
        JSONObject d=request().put("room","ABCDEF").put("revision",1).put("manual",true).put("prime",true);
        p.fromStudio(d);tick(200);SimulatedEngine old=decoder;
        assertFalse(old.running);
        p.fromStudio(d.put("id",1).put("revision",2).put("manual",false).put("prime",false).put("waitMs",1200));
        tick(1100);assertTrue(old.released);assertFalse(decoder.running);
        tick(10000);assertEquals("1",p.song.id);assertEquals(9900,p.position(),15);
        assertEquals(0,decoder.seeks);
    }
    @Test public void delayedSeekDoesNotTriggerSeekLoop(){
        for(boolean bt:new boolean[]{false,true})for(int delay:new int[]{90,250,400}){
            RoomTiming t=new RoomTiming();
            assertTrue(t.jumpStreaming(2000,3000,true,bt));t.sought(3000);
            double lag=delay;
            for(int ms=3000+delay;ms<19000;ms+=240){
                int diff=(int)Math.round(lag);
                float rate=t.speed(diff);
                assertFalse(t.jumpStreaming(diff,ms,true,bt));
                lag-=240*(rate-1);
            }
            assertEquals(0,lag,20);
            assertFalse(t.jumpStreaming(800,20000,true,bt));
            assertTrue(t.jumpStreaming(800,20650,true,bt));
        }
    }
    @Test public void differentBluetoothDelaysConvergeWithoutRepeatedSeeks()throws Exception{
        Playback guest=Robolectric.buildService(Playback.class).create().get();guest.attach(true);
        SimulatedEngine left=new SimulatedEngine(62000,20){int routeDelayMs(){return 160;}};
        SimulatedEngine right=new SimulatedEngine(62000,600){int routeDelayMs(){return 70;}};
        left.bt=right.bt=true;
        p.engineFactory=()->left;guest.engineFactory=()->right;
        try{
            JSONObject d=request().put("room","ABCDEF").put("revision",1).put("waitMs",1350);
            p.fromStudio(d);guest.fromStudio(d);tick(1330);
            assertFalse(left.isPlaying()||right.isPlaying());
            tick(11020);
            assertEquals(p.song.id,guest.song.id);
            assertEquals(11000,p.roomPositionMs(),45);
            assertEquals(p.roomPositionMs(),guest.roomPositionMs(),45);
            assertEquals(0,left.seeks+right.seeks);
            d.put("revision",2).put("position",11).put("waitMs",0).put("play",false);
            p.fromStudio(d);guest.fromStudio(d);tick(600);
            assertFalse(left.isPlaying()||right.isPlaying());
            d.put("revision",3).put("waitMs",1350).put("play",true);
            p.fromStudio(d);guest.fromStudio(d);tick(12350);
            assertEquals(22000,p.roomPositionMs(),45);
            assertEquals(p.roomPositionMs(),guest.roomPositionMs(),45);
            assertTrue(left.seeks<=1&&right.seeks<=1);
        }finally{guest.stopPlayback();guest.onDestroy();}
    }
    @Test public void bluetoothSmoothingDoesNotKeepSeeking()throws Exception{
        JSONObject d=request().put("room","ABCDEF").put("revision",1).put("btOffset",120);
        p.fromStudio(d);decoder.bt=true;tick(9000);
        assertTrue(decoder.seeks<=1);assertEquals(9000,p.roomPositionMs(),45);
        assertEquals(120,p.position()-p.roomPositionMs());
        decoder.bt=false;tick(9000);assertEquals(p.position(),p.roomPositionMs());
        assertEquals(18000,p.position(),42);
        p.fromStudio(d.put("revision",2).put("play",false).put("position",18));tick(500);
        assertFalse(p.advancing());assertEquals(18000,p.position(),40);
    }
    @Test public void noJumpWhileBufferingAndOneAfterStall()throws Exception{
        p.fromStudio(request().put("room","ABCDEF").put("revision",1));tick(1000);
        decoder.stall(true);tick(1900);int before=decoder.seeks;
        decoder.stall(false);tick(1800);
        assertEquals(before+1,decoder.seeks);assertEquals(4700,p.position(),45);
    }
}
