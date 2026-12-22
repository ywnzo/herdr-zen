# SSH algorithms and security providers are selected by class name.
-keep class com.jcraft.jsch.** { *; }
-keep class org.bouncycastle.** { *; }
-dontwarn com.jcraft.jsch.junixsocket.**
-dontwarn org.newsclub.net.unix.**
-dontwarn com.jcraft.jsch.jzlib.**
-dontwarn com.jcraft.jzlib.**
# Optional desktop-only Pageant, LDAP, Kerberos and logging adapters.
-dontwarn com.sun.jna.**
-dontwarn javax.naming.**
-dontwarn org.apache.logging.log4j.**
-dontwarn org.ietf.jgss.**
-dontwarn org.slf4j.**
