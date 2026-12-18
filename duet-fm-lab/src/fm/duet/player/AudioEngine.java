package fm.duet.player;

import android.net.Uri;
import java.util.function.Consumer;
import java.util.function.BiConsumer;

// All commands and events run on the playback service's main looper.
abstract class AudioEngine {
    Consumer<AudioEngine> prepared, failed, completed, seekComplete, sessionChanged;
    BiConsumer<AudioEngine,Boolean> buffering;
    private String source;
    boolean preferIpv4;
    final void setDataSource(String url){source=url;}
    final void prepareAsync(){prepare(Uri.parse(source));source=null;}
    abstract void prepare(Uri uri);
    abstract void start();
    abstract void pause();
    abstract boolean isPlaying();
    abstract int getCurrentPosition();
    abstract int getDuration();
    abstract int getAudioSessionId();
    abstract void seekTo(int target);
    abstract void setSpeed(float speed);
    abstract void setVolume(float gain);
    abstract void release();
    int routeDelayMs(){return 0;}
    boolean bluetooth(){return false;}
    String format(){return "";}
    int bufferedMs(){return 0;}
}
