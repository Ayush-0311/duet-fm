package fm.duet.player;
import java.net.*;
public final class Probe {
 public static void main(String[] args) {
    for(String q:args){
        System.out.println("Query "+q);
        try {
            var hits=LabSource.find(q);
            for(var s:hits.subList(0,Math.min(hits.size(),4)))System.out.println(s.title+" - "+s.artist+" "+s.seconds+"s");
            if(Boolean.getBoolean("lab.fixture")){
                var rows=new java.util.ArrayList<String>();
                for(var s:hits)rows.add(LabSource.key(s.id)+"\t"+s.seconds+"\t"+s.verified+"\t"+
                    s.title.replaceAll("[\\t\\n\\r]"," ")+"\t"+s.artist.replaceAll("[\\t\\n\\r]"," "));
                java.nio.file.Files.write(java.nio.file.Path.of("build",q.replaceAll("[^a-zA-Z]","")+".tsv"),rows);
            }
            if(hits.isEmpty()){System.out.println("Empty");continue;}
            var sample=hits.get(0);
            for(var h:hits){
                if(q.equalsIgnoreCase("Pal Pal Afusic")&&h.artist.toLowerCase().contains("afusic")&&Math.abs(147-h.seconds)<=3||
                   q.equalsIgnoreCase("Pasoori")&&h.artist.startsWith("Coke Studio")&&h.title.contains("Pasoori")){
                    sample=h;break;
                }
            }
            System.out.println("Audio check "+sample.title+" "+sample.seconds+"s");
            String url=LabSource.resolve(LabSource.key(sample.id));
            HttpURLConnection c=(HttpURLConnection)new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(5000);c.setReadTimeout(5000);
            c.setRequestProperty("Range","bytes=0-511");
            System.out.println("Media "+c.getResponseCode()+" "+c.getContentType());
            if(c.getResponseCode()==206||c.getResponseCode()==200)try(var in=c.getInputStream()){
                System.out.println("Bytes "+in.readNBytes(512).length);
            }
            c.disconnect();
        }catch(Throwable e){for(Throwable t=e;t!=null;t=t.getCause()){
            String msg=String.valueOf(t.getMessage()).replaceAll("https?://[^ ]+","[URL]");
            System.out.println(t.getClass().getSimpleName()+" "+msg.substring(0,Math.min(100,msg.length()))+" "+t.getStackTrace()[0]);
        }}
    }
 }
}