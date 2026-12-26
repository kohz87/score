# The app writes no log. What a library would write is taken out of a release as well.
-assumenosideeffects class android.util.Log {
    public static boolean isLoggable(...) return false;
    public static int v(...) return 0;
    public static int d(...) return 0;
    public static int i(...) return 0;
    public static int w(...) return 0;
    public static int e(...) return 0;
    public static int wtf(...) return 0;
    public static int println(...) return 0;
}
# OkHttp knows other programs' TLS too; Android's own is used.
-dontwarn org.bouncycastle.jsse.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**
# A stack trace says where, not what: names of files stay out.
-renamesourcefileattribute x
