package fm.duet.player;

import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import org.json.*;
import java.io.*;
import static fm.duet.player.Music.*;

public final class Studio extends Activity implements ServiceConnection {
    WebView web;
    Playback service;
    boolean visible,bound;
    ValueCallback<Uri[]> picker;
    String pending;
    private boolean chatRequested,chatOpening;
    private void acceptChatTap(Intent intent){
        if(intent!=null&&ChatAlerts.OPEN.equals(intent.getAction())){
            chatRequested=true;intent.setAction(null);
        }
    }
    private void showPendingChat(Playback s){
        if(!chatRequested||chatOpening||!visible)return;
        if(s.room.isEmpty()||s.chatAlerts.unread()==0){chatRequested=false;return;}
        chatOpening=true;
        web.evaluateJavascript("window.nativeOpenChat?.()",result->{
            chatOpening=false;
            if("true".equals(result))chatRequested=false;
        });
    }
    static boolean own(Uri url){
        return "https".equals(url.getScheme())&&Uri.parse(SITE).getAuthority().equals(url.getAuthority());
    }
    // Intercept only same-origin subresource requests. No room identity or stream is forwarded.
    private WebResourceResponse labSearch(Uri u, WebResourceRequest req){
        int code=403;
        String json="{}";
        if(!req.isForMainFrame()&&"GET".equals(req.getMethod())&&labEnabled(this)){
            try{
                JSONArray rows=new JSONArray();
                for(LabSource.Hit h:LabSource.find(u.getQueryParameter("q"))){
                    rows.put(new JSONObject().put("id",LabSource.key(h.id)).put("title",h.title)
                        .put("artist",h.artist).put("duration",h.seconds).put("channelVerified",h.verified));
                }
                if(labEnabled(this)){
                    code=200;json=new JSONObject().put("items",rows).toString();
                }
            }catch(Exception|LinkageError e){code=503;}
        }
        return new WebResourceResponse("application/json","UTF-8",code,code==200?"OK":"Unavailable",
            java.util.Collections.singletonMap("Cache-Control","no-store"),
            new ByteArrayInputStream(json.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }
    private void checkInviteVersion(Intent intent){
        if(invite(intent).isEmpty())return;
        String raw=intent.getData().getQueryParameter("v");
        if(raw!=null&&raw.matches("[0-9]{1,6}")&&Integer.parseInt(raw)>BuildConfig.VERSION_CODE){
            android.widget.Toast.makeText(this,"This invite is from a newer version of Duet FM. Ask your friend for the latest APK.",android.widget.Toast.LENGTH_LONG).show();
        }
    }
    String invite(Intent intent){
        Uri u=intent.getData();
        if(u==null||!"duetlab".equals(u.getScheme())||!"room".equals(u.getHost()))return "";
        String code=u.getLastPathSegment();
        return code!=null&&code.matches("[A-Z2-9]{6}")?code:"";
    }
    private String inviteSecret(Intent intent){
        if(invite(intent).isEmpty())return "";
        String value=intent.getData().getFragment();
        return value!=null&&value.matches("k=[a-zA-Z0-9_-]{43}")?value.substring(2):"";
    }
    @Override protected void onCreate(Bundle b){
        super.onCreate(b);
        web=new WebView(this);
        web.setBackgroundColor(0xff101014);
        web.setOnApplyWindowInsetsListener((v,insets)->{
            v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(web);
        WebSettings settings=web.getSettings();
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
                if(!req.isForMainFrame())return false;
                Uri u=req.getUrl();
                if(own(u)&&"/".equals(u.getPath()))return true;
                if("https".equals(u.getScheme())&&req.hasGesture()){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(Exception ignored){}
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                Uri url=req.getUrl();
                if(!own(url))return null;
                String path=url.getPath();
                if(path==null)return null;
                if("/lab-search".equals(path))return labSearch(url,req);
                String asset;
                if(path.equals("/"))asset="ui/index.html";
                else if(path.matches("/(art/[0-5]\\.webp|art/hero\\.webp|art/signal\\.svg|tracks\\.json)"))asset=path.substring(1);
                else if(path.matches("/[a-zA-Z0-9-]+\\.(js|css|svg|png|webmanifest)"))asset="ui"+path;
                else return null;
                String mime=asset.endsWith(".js")?"application/javascript":asset.endsWith(".css")?"text/css":
                   asset.endsWith(".html")?"text/html":asset.endsWith(".webp")?"image/webp":asset.endsWith(".svg")?"image/svg+xml":
                   asset.endsWith(".png")?"image/png":"application/json";
                try{return new WebResourceResponse(mime,"UTF-8",getAssets().open(asset));}
                catch(IOException e){return new WebResourceResponse("text/plain","UTF-8",null);}
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onJsPrompt(WebView v,String url,String message,String value,JsPromptResult result){
                if(!own(Uri.parse(url))){result.cancel();return true;}
                if("duet-metadata".equals(message)){
                    try{if(service!=null)service.refreshMetadata(new JSONObject(value));result.confirm("ok");}
                    catch(JSONException bad){result.confirm("error");}return true;
                }
                if("duet-clock".equals(message)){
                    try{if(service!=null)service.align(new JSONObject(value));result.confirm("ok");}
                    catch(JSONException bad){result.confirm("error");}return true;
                }
                if("duet-chat-read".equals(message)){
                    try{
                        JSONObject mark=new JSONObject(value);
                        if(service!=null&&visible)service.chatAlerts.read(mark.optString("code"),mark.optLong("through",-1));
                        result.confirm("ok");
                    }catch(JSONException bad){result.confirm("error");}
                    return true;
                }
                if("duet-members".equals(message)){
                    try{
                        JSONObject snapshot=new JSONObject(value);
                        JSONObject events=service==null?null:service.roomEvents(snapshot);
                        result.confirm(events==null?"null":events.toString());
                        if(Build.VERSION.SDK_INT>=33&&visible&&
                            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED&&
                            !getSharedPreferences("lab",0).getBoolean("askedForJoins",false)){
                            getSharedPreferences("lab",0).edit().putBoolean("askedForJoins",true).apply();
                            web.post(()->{if(visible&&!isFinishing())requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},28);});
                        }
                    }catch(JSONException e){result.confirm("null");}
                    return true;
                }
                if("duet-version".equals(message)){
                    result.confirm(BuildConfig.VERSION_CODE+"|"+BuildConfig.VERSION_NAME);return true;
                }
                if("duet-erase".equals(message)&&"confirm".equals(value)){
                    pending=null;
                    if(service!=null){service.stopPlayback();service.deviceFiles.clear();}
                    getSharedPreferences("lab",0).edit().clear().apply();
                    getSharedPreferences("listening",0).edit().clear().apply();
                    WebStorage.getInstance().deleteAllData();
                    web.clearHistory();web.clearCache(true);
                    android.webkit.CookieManager.getInstance().removeAllCookies(null);
                    result.confirm("ok");return true;
                }
                if("duet-stats".equals(message)){
                    if(service!=null&&("on".equals(value)||"off".equals(value)))service.history("on".equals(value));
                    result.confirm(service==null?"{}":service.statistics("clear".equals(value)));return true;
                }
                if("duet-lab".equals(message)){
                    if("on".equals(value)||"off".equals(value)){
                        getSharedPreferences("lab",0).edit().putBoolean("enabled","on".equals(value)).apply();
                        if(service!=null)service.sourceChanged();
                    }
                    result.confirm(labEnabled(Studio.this)?"on":"off");return true;
                }
                if("duet-restore".equals(message)){
                    result.confirm(service==null?"binding":service.restore());return true;
                }
                if("duet-pick".equals(message)){
                    try{
                        Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("audio/*")
                            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);
                        startActivityForResult(pick,16);result.confirm("ok");
                    }catch(Exception e){result.confirm("error");}
                    return true;
                }
                if(!"duet".equals(message)){result.cancel();return true;}
                try{
                    if(service==null)pending=value;
                    else service.fromStudio(new JSONObject(value));
                    result.confirm("ok");
                }catch(Exception e){result.confirm("error");}
                return true;
            }
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> callback,FileChooserParams params){
                if(picker!=null)picker.onReceiveValue(null);
                picker=callback;
                try{startActivityForResult(params.createIntent(),15);}
                catch(Exception e){picker=null;callback.onReceiveValue(null);}
                return true;
            }
        });
        bound=bindService(new Intent(this,Playback.class),this,BIND_AUTO_CREATE);
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::back);
        acceptChatTap(getIntent());checkInviteVersion(getIntent());
        String code=invite(getIntent());
        String secret=inviteSecret(getIntent());
        web.loadUrl(SITE+"/"+(code.isEmpty()?"":"?room="+code)+(secret.isEmpty()?"":"#k="+secret));
        getIntent().setData(null);
    }
    @Override protected void onActivityResult(int request,int status,Intent result){
        super.onActivityResult(request,status,result);
        if(request==16&&status==RESULT_OK&&result!=null&&service!=null)importAudio(result);
        if(request==15&&picker!=null){
            Uri[] values=WebChromeClient.FileChooserParams.parseResult(status,result);
            if(values!=null)for(Uri u:values)if(!"content".equals(u.getScheme())){values=null;break;}
            picker.onReceiveValue(values);picker=null;
        }
    }
    // Only the system picker supplies file URIs. The page sees content hashes, never URIs.
    void importAudio(Intent result){
        final Playback owner=service;
        java.util.List<Uri> chosen=new java.util.ArrayList<>();
        ClipData clip=result.getClipData();
        if(clip!=null){
            for(int i=0;i<clip.getItemCount()&&i<50;i++)chosen.add(clip.getItemAt(i).getUri());
        }else if(result.getData()!=null)chosen.add(result.getData());
        net.execute(()->{
            JSONArray files=new JSONArray();
            java.util.Map<String,Uri> accepted=new java.util.HashMap<>();
            for(Uri uri:chosen)try{
                if(uri==null||!"content".equals(uri.getScheme()))continue;
                String type=getContentResolver().getType(uri);
                if(type==null||!type.startsWith("audio/"))continue;
                String title="Device audio";
                String col=android.provider.OpenableColumns.DISPLAY_NAME;
                try(android.database.Cursor c=getContentResolver().query(uri,new String[]{col},null,null,null)){
                    if(c!=null&&c.moveToFirst()&&c.getString(0)!=null)title=c.getString(0);
                }
                java.security.MessageDigest hash=java.security.MessageDigest.getInstance("SHA-256");
                try(java.io.InputStream in=getContentResolver().openInputStream(uri)){
                    if(in==null)continue;
                    byte[] buffer=new byte[65536];
                    for(int n;(n=in.read(buffer))!=-1;)hash.update(buffer,0,n);
                }
                StringBuilder hex=new StringBuilder("local:");
                for(byte b:hash.digest())hex.append(Character.forDigit((b&255)>>4,16)).append(Character.forDigit(b&15,16));
                String id=hex.toString();
                if(accepted.containsKey(id))continue;
                files.put(new JSONObject().put("id",id).put("title",title).put("duration",0));
                accepted.put(id,uri);
            }catch(Exception ignored){}
            main.post(()->{
                if(isDestroyed()||owner!=service)return;
                if(files.length()==0){owner.toast("Choose a playable audio file.");return;}
                owner.deviceFiles.putAll(accepted);
                web.evaluateJavascript("window.nativeFiles?.("+files+")",null);
            });
        });
    }
    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);acceptChatTap(intent);checkInviteVersion(intent);
        String code=invite(intent);
        if(!code.isEmpty())web.evaluateJavascript("window.newInvite?.('"+code+"','"+inviteSecret(intent)+"')",null);
        intent.setData(null);
    }
    @Override public void onServiceConnected(ComponentName n,IBinder b){
        service=((Playback.Local)b).get();service.history(false);service.attach(visible);
        if(pending!=null)try{service.fromStudio(new JSONObject(pending));pending=null;}catch(Exception ignored){}
    }
    @Override public void onServiceDisconnected(ComponentName n){service=null;}
    final Runnable poll=new Runnable(){
        public void run(){
            if(!visible)return;
            Playback s=service;
            if(s!=null&&s.song!=null){
                showPendingChat(s);
                if(s.stopped){
                    s.stopped=false;
                    web.evaluateJavascript("window.nativeStopped?.()",null);
                }
                String js="window.nativeUpdate?.("+JSONObject.quote(s.song.id)+","+s.roomPositionMs()+","+s.playing+","+s.ready+","+s.revision+","+s.duration()+","+s.advancing()+","+JSONObject.quote(s.outputLabel())+")";
                web.evaluateJavascript(js,null);
            }
            main.postDelayed(this,350);
        }
    };
    @Override protected void onResume(){
        super.onResume();visible=true;web.onResume();
        if(service!=null)service.attach(true);
        web.evaluateJavascript("window.nativeResume?.()",null);
        main.removeCallbacks(poll);main.post(poll);
    }
    @Override protected void onPause(){
        visible=false;main.removeCallbacks(poll);
        if(service!=null)service.attach(false);
        web.onPause();super.onPause();
    }
    void back(){web.evaluateJavascript("window.nativeBack?.()",v->{if(!"true".equals(v))moveTaskToBack(true);});}
    // API 33+ dispatches gestures through the registered OnBackInvokedCallback.
    @Override public boolean onKeyUp(int keyCode,KeyEvent event){
        if(Build.VERSION.SDK_INT<33&&keyCode==KeyEvent.KEYCODE_BACK&&!event.isCanceled()){back();return true;}
        return super.onKeyUp(keyCode,event);
    }
    @Override protected void onDestroy(){
        main.removeCallbacks(poll);
        if(bound)unbindService(this);
        web.destroy();super.onDestroy();
    }
}
