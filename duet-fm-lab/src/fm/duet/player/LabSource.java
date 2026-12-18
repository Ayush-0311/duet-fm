package fm.duet.player;

import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import org.schabi.newpipe.extractor.*;
import org.schabi.newpipe.extractor.downloader.*;
import org.schabi.newpipe.extractor.stream.*;

// The room syncs a device-resolved reference. A signed media URL never enters the room or WebView.
final class LabSource {
    static final String PREFIX="local:64756574666d2d6c61622d6e6577706970652d7631";
    private static boolean initialized;
    private static final ThreadLocal<Long> limit=new ThreadLocal<>();
    static final ExecutorService audio=new ThreadPoolExecutor(2,2,30,TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(4),new ThreadPoolExecutor.AbortPolicy());
    static final Semaphore searches=new Semaphore(2);

    static String key(String id) {
        if(id==null||!id.matches("[a-zA-Z0-9_-]{11}"))throw new IllegalArgumentException();
        StringBuilder key=new StringBuilder(PREFIX);
        for(char ch:id.toCharArray())key.append(Integer.toHexString(ch));
        return key.toString();
    }
    static String decode(String key) {
        if(key==null||!key.startsWith(PREFIX)||key.length()!=70)return null;
        StringBuilder id=new StringBuilder();
        for(int i=PREFIX.length();i<70;i+=2){
            int a=Character.digit(key.charAt(i),16),b=Character.digit(key.charAt(i+1),16);
            if(a<0||b<0)return null;
            id.append((char)(a*16+b));
        }
        return id.toString().matches("[a-zA-Z0-9_-]{11}")&&key(id.toString()).equals(key)?id.toString():null;
    }
    static String art(String id){return "https://i.ytimg.com/vi/"+id+"/hqdefault.jpg";}
    static boolean allowed(String url,boolean media){
        try{
            URI uri=new URI(url);
            String host=uri.getHost();
            return "https".equals(uri.getScheme())&&uri.getPort()==-1&&uri.getUserInfo()==null&&
                uri.getFragment()==null&&host!=null&&(media?host.endsWith(".googlevideo.com"):
                (host.equals("youtube.com")||host.endsWith(".youtube.com")||host.equals("youtubei.googleapis.com")));
        }catch(Exception e){return false;}
    }
    private static synchronized void init(){
        if(initialized)return;
        NewPipe.init(new Transport());
        initialized=true;
    }
    static final class Hit {
        final String id,title,artist;
        final int seconds;
        final boolean verified;
        Hit(String video, StreamInfoItem item){
            id=video; title=item.getName();artist=item.getUploaderName();
            seconds=(int)item.getDuration();verified=item.isUploaderVerified();
        }
    }
    static List<Hit> find(String query)throws Exception {
        if(query==null||query.trim().isEmpty()||query.length()>120)throw new IOException();
        if(!searches.tryAcquire(900,TimeUnit.MILLISECONDS))throw new IOException();
        try{
            limit.set(System.nanoTime()+TimeUnit.SECONDS.toNanos(8));
            init();
            var search=ServiceList.YouTube.getSearchExtractor(query.trim(),Collections.singletonList("videos"),null);
            search.fetchPage();
            Map<String,Hit> found=new LinkedHashMap<>();
            for(Object o:search.getInitialPage().getItems()){
                if(!(o instanceof StreamInfoItem))continue;
                StreamInfoItem s=(StreamInfoItem)o;
                if(s.getDuration()<45||s.getDuration()>1200||s.getName()==null||s.getUploaderName()==null)continue;
                try{
                    String id=ServiceList.YouTube.getStreamLHFactory().getId(s.getUrl());
                    if(id.matches("[a-zA-Z0-9_-]{11}"))found.put(id,new Hit(id,s));
                }catch(Exception ignore){}
                if(found.size()>=12)break;
            }
            return new ArrayList<>(found.values());
        }finally{limit.remove();searches.release();}
    }
    private static final ThreadLocal<Boolean> preferV4=new ThreadLocal<>();
    static String resolve(String key)throws Exception {return resolve(key,true);}
    static String resolve(String key,boolean firstRoute)throws Exception {
        String id=decode(key);
        if(id==null)throw new IOException();
        limit.set(System.nanoTime()+TimeUnit.SECONDS.toNanos(14));
        preferV4.set(firstRoute);
        try{
            init();
            StreamExtractor e=ServiceList.YouTube.getStreamExtractor("https://www.youtube.com/watch?v="+id);
            e.fetchPage();
            AudioStream best=null;
            for(AudioStream s:e.getAudioStreams()){
                if(!s.isUrl()||s.getDeliveryMethod()!=DeliveryMethod.PROGRESSIVE_HTTP||
                    s.getFormat()!=MediaFormat.M4A||!allowed(s.getContent(),true))continue;
                if(best==null||s.getAverageBitrate()>best.getAverageBitrate())best=s;
            }
            if(best==null)throw new IOException("No compatible audio");
            return best.getContent();
        }finally{limit.remove();preferV4.remove();}
    }
    // A media URL can point to an IPv6-only edge chosen during metadata lookup.
    // Prefer IPv4 on dual-stack networks for that lookup, retaining every IPv6 route.
    static List<InetAddress> mediaRoutes(List<InetAddress> addresses){
        List<InetAddress> routes=new ArrayList<>(addresses);
        routes.sort(Comparator.comparingInt(a->a instanceof Inet4Address?0:1));
        return routes;
    }
    private static final class Transport extends Downloader {
        private static final okhttp3.OkHttpClient normal=new okhttp3.OkHttpClient.Builder()
            .followRedirects(false).connectTimeout(3,TimeUnit.SECONDS)
            .readTimeout(6,TimeUnit.SECONDS).build();
        private static final okhttp3.OkHttpClient media=normal.newBuilder()
            .dns(host->mediaRoutes(okhttp3.Dns.SYSTEM.lookup(host)))
            .fastFallback(false).connectTimeout(2,TimeUnit.SECONDS).build();

        public Response execute(Request r)throws IOException{
            if(!allowed(r.url(),false)||!("GET".equals(r.httpMethod())||"POST".equals(r.httpMethod())))
                throw new IOException("Unsupported request");
            Long deadline=limit.get();
            long remaining=deadline==null?5000:TimeUnit.NANOSECONDS.toMillis(deadline-System.nanoTime());
            if(remaining<=0)throw new SocketTimeoutException();
            okhttp3.Request.Builder b=new okhttp3.Request.Builder().url(r.url());
            for(var h:r.headers().entrySet()){
                String name=h.getKey();
                if(name.equalsIgnoreCase("Cookie")||name.equalsIgnoreCase("Authorization")||name.equalsIgnoreCase("Accept-Encoding"))continue;
                for(String value:h.getValue())b.addHeader(name,value);
            }
            b.header("Accept-Encoding","identity");
            if("POST".equals(r.httpMethod()))
                b.post(okhttp3.RequestBody.create(r.dataToSend()==null?new byte[0]:r.dataToSend(),null));
            okhttp3.Call call=(Boolean.TRUE.equals(preferV4.get())?media:normal).newCall(b.build());
            call.timeout().timeout(remaining,TimeUnit.MILLISECONDS);
            try(okhttp3.Response reply=call.execute()){
                if(reply.code()!=200)throw new IOException("HTTP "+reply.code());
                ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                try(InputStream in=reply.body().byteStream()){
                    byte[] buf=new byte[16384];int n;
                    while((n=in.read(buf))!=-1){
                        if(bytes.size()+n>6500000||deadline!=null&&System.nanoTime()>deadline)throw new IOException("Response limit");
                        bytes.write(buf,0,n);
                    }
                }
                return new Response(reply.code(),reply.message(),reply.headers().toMultimap(),bytes.toString("UTF-8"),r.url());
            }
        }
    }
}
