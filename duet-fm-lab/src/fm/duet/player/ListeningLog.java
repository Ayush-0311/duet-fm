package fm.duet.player;

import android.content.Context;
import java.time.LocalDate;
import java.util.Iterator;
import org.json.JSONObject;

// A service-owned counter so background audio counts even when the activity is destroyed.
final class ListeningLog {
    private JSONObject days;
    private Music current;
    private int previous;
    private long stamp;
    private String today;
    ListeningLog(Context context){
        context.getSharedPreferences("listening",0).edit().remove("days").apply();
        days=new JSONObject();
        prune();
    }
    private void prune(){
        LocalDate date=LocalDate.now();
        today=date.toString();
        String oldest=date.minusDays(29).toString();
        for(Iterator<String> it=days.keys();it.hasNext();){
            String key=it.next();
            if(key.compareTo(oldest)<0||key.compareTo(today)>0){it.remove();}
        }
    }
    void observe(Music item,int position,long now){
        if(current!=null&&item!=null&&current.id.equals(item.id)){
            long elapsed=now-stamp,delta=(long)position-previous;
            if(delta>0&&elapsed>0&&delta<=elapsed+1500){
                try{
                    if(!LocalDate.now().toString().equals(today))prune();
                    JSONObject day=days.optJSONObject(today);
                    if(day==null){day=new JSONObject();days.put(today,day);}
                    JSONObject record=day.optJSONObject(item.id);
                    if(record==null){
                        record=new JSONObject().put("title",item.title).put("artist",item.artist);
                        day.put(item.id,record);
                    }
                    record.put("ms",record.optLong("ms")+Math.min(elapsed,delta));
                    
                }catch(Exception ignored){}
            }
        }
        stamp=now;previous=position;current=item;
    }
    String read(boolean clear){
        if(clear){current=null;days=new JSONObject();}
        prune();return days.toString();
    }
}