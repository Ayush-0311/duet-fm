package fm.duet.player;

import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import java.net.HttpURLConnection;
import android.net.Uri;
import org.json.*;
import java.io.*;

// Match a recording locally. The service publishes a new shared ID only after preparation.
final class Recording {
    private static final Pattern variant=Pattern.compile("\\b(?:cover|mashup|medley|remix|lo fi|lofi|karaoke|reprise|slowed|sped up|instrumental|acoustic|edit|live|reverb|tribute|nightcore|unplugged|8d|teaser|reaction|shorts|ringtone|extended|mix|remake|rework|instrumentals|dialogue|short version|speed up|recreated|mash up|remastered|male version|female version|tutorial|choreography|preview|sped|chipmunk|remastered version|mashup version|reprise version|dj version|reimagined|concert|with dialogue|dubbed|bootleg)\\b");
    static String clean(String value){
        return value.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{M}\\p{N}]+"," ").trim();
    }
    static String title(String s){
        return clean(s.replaceFirst("(?i)\\s*[(\\[]from\\s+.*$","")
            .replaceFirst("(?i)\\s*[(\\[]?official (?:music )?(?:audio|video|song)\\b.*$","")
            .replaceFirst("(?i)\\s*[(\\[]?(?:full )?(?:audio|lyrics?)\\s*[)\\]]?$",""));
    }
    static String primary(String artist){
        return clean(artist.split("(?i),| & | and | feat\\.? | - Topic| x | featuring | ft\\.? ",2)[0]);
    }
    // "Live" can be a verb and "Mix" part of a band name. Treat them as
    // editions only in the title's version markers, never in artist credits.
    private static final Pattern edition=Pattern.compile(
        "(?i)(?:[(\\[]|\\s[-–—:]\\s*)\\s*(?:live|mix)\\b|\\blive (?:at|from|version|in concert|session|performance|recording)\\b");
    private static boolean variantOf(String name,String artist){
        String key=bare(title(name),primary(artist));
        if(edition.matcher(name).find()||key.endsWith(" live")||key.endsWith(" mix"))return true;
        return variant.matcher(clean(name+" "+artist).replaceAll("\\b(?:live|mix)\\b"," ")).find();
    }
    private static Set<String> credits(String artist){
        Set<String> result=new HashSet<>();
        for(String part:artist.split("(?i),| & | and | feat\\.? | x | featuring | ft\\.? ")){
            String name=primary(part);
            if(!name.isEmpty()&&!name.matches("(?:sony music(?: india)?|t series|zee music company|universal music(?: india)?)"))
                result.add(name);
        }
        return result;
    }
    static boolean usable(Music song){
        String by=primary(song.artist);
        return song.online()&&song.length>=60000&&song.length<=1200000&&!title(song.title).isEmpty()&&
            by.length()>=2&&!by.equals("unknown artist")&&!by.equals("duet fm")&&!by.equals("various artists")&&
            !variantOf(song.title,song.artist);
    }
    static String bare(String key,String artist){
        if(key.startsWith(artist+" "))return key.substring(artist.length()+1);
        if(key.endsWith(" "+artist))return key.substring(0,key.length()-artist.length()-1);
        return key;
    }
    static boolean matches(Music song,String name,String artist,int seconds){
        if(seconds<60||Math.abs((long)song.length/1000-seconds)>2||!usable(song))return false;
        String key=title(song.title),by=primary(song.artist),other=title(name),channel=primary(artist);
        if(other.isEmpty()||variantOf(name,artist))return false;
        Set<String> a=credits(song.artist),b=credits(artist);
        if(a.size()>1&&b.size()>1&&!a.equals(b))return false;
        // An artist appearing only in the title or in the middle of a channel
        // name (e.g. "Artist Fan Club") is not a reliable performer credit.
        boolean credited=by.equals(channel);
        if(!credited)for(String part:artist.split("(?i),| & | and | feat\\.? | x | featuring | ft\\.? ")){
            if(by.equals(primary(part))){credited=true;break;}
        }
        return credited&&(other.equals(key)||bare(other,by).equals(bare(key,by)));
    }
    static boolean equivalent(Music a,Music b){
        return a.id.equals(b.id)||(a.online()&&b.online()&&
            (matches(a,b.title,b.artist,b.length/1000)||matches(b,a.title,a.artist,a.length/1000)));
    }
    static List<Music> replace(List<Music> queue,Music old,Music replacement){
        List<Music> next=new ArrayList<>();
        // A replacement with less detailed metadata must not hide a different duet.
        Music detailed=credits(old.artist).size()>=credits(replacement.artist).size()?old:replacement;
        for(Music t:queue){
            if(t.id.equals(old.id))next.add(replacement);
            else if(!t.id.equals(replacement.id)&&!equivalent(t,detailed))next.add(t);
        }
        return next;
    }
    private static final ExecutorService lookups=new ThreadPoolExecutor(2,2,15,TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(4),new ThreadPoolExecutor.AbortPolicy());
    // Resolve fresh URLs locally; a room can never supply a media URL.
    static final class Plan {
        static final int MAX=3;
        final Music original;
        final boolean allowExtra,allowLab;
        final List<Music> queue;
        private final Set<String> seen=new HashSet<>();
        private final ArrayDeque<Music> options=new ArrayDeque<>();
        private final CompletionService<List<Music>> results=new ExecutorCompletionService<>(lookups);
        private int pending;
        void exclude(Collection<String> ids){seen.addAll(ids);}
        volatile boolean cancelled;
        private int stage,tries;

        Plan(Music original,List<Music> queue,boolean extra,boolean lab){
            this.original=original;this.queue=new ArrayList<>(queue);
            allowExtra=extra;allowLab=lab;seen.add(original.id);
        }
        boolean permits(Music item){
            return item.online()&&(!item.extra()||allowExtra)&&(!item.lab()||allowLab);
        }
        private boolean active(){return !cancelled;}
        private void offer(Music candidate){
            if(seen.contains(candidate.id)||!permits(candidate)||
                !matches(original,candidate.title,candidate.artist,candidate.length/1000))return;
            seen.add(candidate.id);options.add(candidate);
        }
        private void collect(Iterable<Music> rows){
            for(Music item:rows){
                if(!active())return;
                if(Math.abs((long)item.length-original.length)<=2000)offer(item);
            }
        }
        private void lookupLab(String q,List<Music> out)throws Exception{
            for(LabSource.Hit hit:LabSource.find(q)){
                if(!active())return;
                out.add(new Music(LabSource.key(hit.id),hit.title,hit.artist,"",hit.seconds));
            }
        }
        private void lookupExtra(String q,List<Music> out)throws Exception{
            HttpURLConnection c=Music.open("https://api-jio-saavan.vercel.app/api/search/songs?limit=15&query="+Uri.encode(q));
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(3000);c.setReadTimeout(4000);
            try{
                if(c.getResponseCode()!=200)return;
                try(InputStream in=c.getInputStream()){
                    JSONArray hits=new JSONObject(Music.read(in)).getJSONObject("data").getJSONArray("results");
                    for(int i=0;active()&&i<Math.min(15,hits.length());i++){
                        JSONObject hit=hits.optJSONObject(i);
                        if(hit==null||!hit.optString("id").matches("[a-zA-Z0-9_-]{8}"))continue;
                        JSONObject artists=hit.optJSONObject("artists");
                        JSONArray names=artists==null?null:artists.optJSONArray("primary");
                        if(names==null)continue;
                        StringJoiner by=new StringJoiner(", ");
                        for(int j=0;j<names.length();j++){
                            JSONObject a=names.optJSONObject(j);if(a!=null)by.add(a.optString("name"));
                        }
                        out.add(new Music("js:"+hit.optString("id"),hit.optString("name"),by.toString(),"",hit.optInt("duration")));
                    }
                }
            }finally{c.disconnect();}
        }
        private void lookup(String q,boolean lab){
            if(!active())return;
            try{
                results.submit(()->{
                    List<Music> hits=new ArrayList<>();
                    if(active()){
                        if(lab)lookupLab(q,hits);
                        else lookupExtra(q,hits);
                    }
                    return hits;
                });
                pending++;
            }catch(RejectedExecutionException ignored){}
        }
        // Called serially on the worker, once per failed source. Try available
        // results before doing network searches, and query each provider once.
        Music next(){
            if(tries>=MAX)return null;
            String q=title(original.title)+" "+primary(original.artist);
            if(q.length()>120||q.trim().length()<3)return null;
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(6);
            while(active()){
                if(!options.isEmpty()){tries++;return options.removeFirst();}
                if(stage==0){stage++;collect(queue);continue;}
                if(stage==1){stage++;if(allowExtra)collect(Music.films.values());continue;}
                if(stage==2){
                    stage++;
                    if(allowExtra)lookup(q,false);
                    if(allowLab)lookup(q,true);
                }
                if(pending==0)return null;
                try{
                    Future<List<Music>> result=results.poll(Math.max(0,deadline-System.nanoTime()),TimeUnit.NANOSECONDS);
                    if(result==null)return null;
                    pending--;collect(result.get());
                }catch(ExecutionException ignored){
                    // Accept results from the remaining provider.
                }catch(InterruptedException e){Thread.currentThread().interrupt();return null;}
            }
            return null;
        }
    }
}
