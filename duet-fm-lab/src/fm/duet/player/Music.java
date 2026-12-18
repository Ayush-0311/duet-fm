package fm.duet.player;

import android.content.Context;
import android.graphics.*;
import android.net.Uri;
import android.os.*;
import android.util.LruCache;
import android.widget.ImageView;
import org.json.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;

final class Music {
    static final String SITE="https://duet-fm-together.marvelousverbena512.chatgpt.site", API="https://api.audius.co/v1/tracks/";
    static final Handler main=new Handler(Looper.getMainLooper());
    static final ExecutorService net=Executors.newFixedThreadPool(5), art=Executors.newFixedThreadPool(3);
    static final LruCache<String,Bitmap> cache=new LruCache<>(15);
    final String id,title,artist,image;
    final int length;
    Music(String key,String name,String by,String cover,int seconds){
        id=key; title=name; artist=by; image=cover; length=seconds*1000;
    }
    static boolean labEnabled(Context c){return c.getSharedPreferences("lab",0).getBoolean("enabled",true);}
    boolean lab(){return LabSource.decode(id)!=null;}
    boolean device(){return id.startsWith("local:")&&!lab();}
    boolean extra(){return id.startsWith("js:");}
    boolean online(){return lab()||extra()||id.startsWith("au:")||id.startsWith("wm:")||id.startsWith("jm:");}
    boolean video(){return false;}
    // Only the selected ID leaves the device. Never accept a stream URL from a room.
    static boolean validAudio(String url){
        try{
            URI u=new URI(url);
            return url.length()<2048&&"https".equals(u.getScheme())&&"aac.saavncdn.com".equals(u.getHost())
                &&u.getUserInfo()==null&&u.getPort()==-1&&u.getFragment()==null;
        }catch(Exception e){return false;}
    }
    static String retryQuality(String mode,int attempt){
        if("Saver".equals(mode)||attempt>=2)return "Saver";
        if(attempt==0)return mode;
        return "Auto".equals(mode)?"High":"Balanced";
    }
    static String[] qualityOrder(String preference){
        if("Saver".equals(preference))return new String[]{"96kbps","160kbps","320kbps"};
        if("Balanced".equals(preference)||"Auto".equals(preference))return new String[]{"160kbps","320kbps","96kbps"};
        return new String[]{"320kbps","160kbps","96kbps"};
    }
    String extraStream()throws Exception{return extraStream("High");}
    String extraStream(String preference)throws Exception{
        if(!id.matches("js:[a-zA-Z0-9_-]{8}"))throw new IOException();
        HttpURLConnection c=open("https://api-jio-saavan.vercel.app/api/songs/"+id.substring(3));
        c.setInstanceFollowRedirects(false);
        try{
            if(c.getResponseCode()!=200)throw new IOException();
            try(InputStream in=c.getInputStream()){
                JSONObject json=new JSONObject(read(in));
                JSONObject hit=json.getJSONArray("data").getJSONObject(0);
                if(!json.optBoolean("success")||!id.equals("js:"+hit.optString("id")))throw new IOException();
                JSONArray options=hit.getJSONArray("downloadUrl");
                String[] rates=qualityOrder(preference);
                for(String quality:rates){
                    for(int i=0;i<options.length();i++){
                        JSONObject opt=options.getJSONObject(i);
                        if(!quality.equals(opt.optString("quality")))continue;
                        String url=opt.optString("url");
                        if(validAudio(url))return url;
                    }
                }
            }
        }finally{c.disconnect();}
        throw new IOException("No playable recording");
    }
    String stream(){
        if(extra()||lab())throw new IllegalStateException("Resolve on an IO thread");
        if(id.equals("wm:gauhar"))return "https://upload.wikimedia.org/wikipedia/commons/2/28/Krishna_Madho_Ram_Narayan.ogg";
        if(id.equals("wm:meeker"))return "https://upload.wikimedia.org/wikipedia/commons/c/cd/MeekerBallGame.ogg";
        if(id.startsWith("jm:"))return SITE+"/api/search?mode=stream&id="+Uri.encode(id);
        return API+id.substring(3)+"/stream?app_name=DuetFM";
    }
    Object key(){if(online()||video()||device()) return id; return Integer.valueOf(id);}
    static Music remote(JSONObject o){
        if(!o.optString("id").matches("[A-Za-z0-9]{3,16}") || o.optBoolean("is_stream_gated") ||
           !o.optBoolean("is_streamable",true) || !o.optBoolean("is_available",true) ||
           o.optJSONObject("access")!=null && !o.optJSONObject("access").optBoolean("stream",true))return null;
        JSONObject a=o.optJSONObject("artwork"),u=o.optJSONObject("user");
        String cover=a==null?"":a.optString("480x480","");
        return new Music("au:"+o.optString("id"),o.optString("title"),u==null?"Audius":u.optString("name","Audius"),
            cover.startsWith("https://")?cover:"art/0.webp",o.optInt("duration"));
    }
    static List<Music> originals(Context c){
        List<Music> items=new ArrayList<>();
        try(InputStream in=c.getAssets().open("tracks.json")){
            JSONArray a=new JSONArray(read(in));
            for(int i=0;i<a.length();i++){
                JSONObject t=a.getJSONObject(i);
                items.add(new Music(""+i,t.getString("title"),"Duet FM Originals","art/"+i+".webp",t.getInt("duration")));
            }
        }catch(Exception e){throw new IllegalStateException(e);}
        return items;
    }
    // Shared catalog IDs keep large queues small on the wire and in the WebView bridge.
    static volatile Map<String,Music> films=Collections.emptyMap();
    static void loadFilms(Context context){
        if(!films.isEmpty())return;
        try(InputStream in=context.getAssets().open("ui/film-data.js")){
            String text=read(in);
            JSONArray rows=new JSONArray(text.substring(text.indexOf('['),text.lastIndexOf(']')+1));
            Map<String,Music> index=new HashMap<>();
            for(int i=0;i<rows.length();i++){
                JSONArray row=rows.getJSONArray(i);
                String id="js:"+row.getString(0);
                index.put(id,new Music(id,row.getString(1),row.getString(2),"https://c.saavncdn.com/"+row.getString(6),row.getInt(5)));
            }
            films=index;
        }catch(Exception e){android.util.Log.w("Duet","Film index unavailable",e);}
    }
    static Music fromRow(JSONObject row,List<Music> library){
        String key=row.optString("id");
        Music film=films.get(key);
        if(film!=null)return film;
        if(key.matches("[0-5]"))return library.get(Integer.parseInt(key));
        if(!key.matches("au:[A-Za-z0-9]{3,16}|js:[a-zA-Z0-9_-]{8}|wm:(gauhar|meeker)|jm:[0-9]{1,12}|local:[a-f0-9]{64}"))return null;
        String image=key.startsWith("local:")?"art/4.webp":"art/0.webp";
        if(row.optString("image").startsWith("https://"))image=row.optString("image");
        String video=LabSource.decode(key);
        if(video!=null)image=LabSource.art(video);
        return new Music(key,row.optString("title","Room track"),row.optString("artist","Duet FM"),image,row.optInt("duration"));
    }
    static List<Music> search(String q,List<Music> library)throws Exception{
        JSONObject data=json(SITE+"/api/search?mode=unified&q="+Uri.encode(q),null);
        JSONArray rows=data.getJSONArray("items");
        List<Music> results=new ArrayList<>();
        for(int i=0;i<rows.length();i++){
            Music t=fromRow(rows.getJSONObject(i),library);
            if(t!=null)results.add(t);
        }
        return results;
    }
    static String read(InputStream in)throws IOException{
        ByteArrayOutputStream buffer=new ByteArrayOutputStream();
        byte[] b=new byte[8192]; int count;
        while((count=in.read(b))!=-1){
            if(buffer.size()>4000000)throw new IOException();
            buffer.write(b,0,count);
        }
        return buffer.toString("UTF-8");
    }
    static HttpURLConnection open(String url)throws IOException{
        HttpURLConnection c=(HttpURLConnection)new URL(url).openConnection();
        c.setConnectTimeout(6500); c.setReadTimeout(9500); c.setUseCaches(false);
        return c;
    }
    static JSONObject json(String url,JSONObject body)throws Exception{
        return json(url,body,"");
    }
    static JSONObject json(String url,JSONObject body,String identity)throws Exception{
        HttpURLConnection c=open(url);
        if(!identity.isEmpty() && url.startsWith(SITE+"/api/rooms")){
            c.setRequestProperty("X-Duet-Key",identity);c.setInstanceFollowRedirects(false);
        }
        try{
            if(url.startsWith(SITE+"/api/search?"))c.setReadTimeout(15500);
            if(body!=null){
                c.setDoOutput(true); c.setRequestProperty("Content-Type","application/json");
                try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes("UTF-8"));}
            }
            int code=c.getResponseCode();
            if(code==403&&url.startsWith(SITE+"/api/rooms"))throw new AccessDenied();
            if(code==404) throw new FileNotFoundException();
            try(InputStream in=code==409?c.getErrorStream():c.getInputStream()){
                JSONObject data=new JSONObject(read(in));
                if(code==409)data.put("conflict",true);
                return data;
            }
        }finally{c.disconnect();}
    }
    static final class AccessDenied extends IOException {}
    interface Picture {void set(Bitmap b);}
    static void picture(Context context,String key,Picture dest){
        Bitmap hit=cache.get(key);
        if(hit!=null){dest.set(hit);return;}
        art.execute(()->{
            HttpURLConnection c=null;
            try{
                if(key.startsWith("https:"))c=open(key);
                try(InputStream in=c==null?context.getAssets().open(key):c.getInputStream()){
                    Bitmap b=BitmapFactory.decodeStream(in);
                    if(b!=null){cache.put(key,b);main.post(()->dest.set(b));}
                }
            }catch(Exception ignored){}finally{if(c!=null)c.disconnect();}
        });
    }
    static void cover(ImageView v,String key){
        if(key.equals(v.getTag()))return;
        v.setTag(key);v.setImageResource(R.drawable.duet);
        picture(v.getContext().getApplicationContext(),key,b->{if(key.equals(v.getTag()))v.setImageBitmap(b);});
    }
}
