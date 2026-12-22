# expo-background-task brings in WorkManager, which opens a Room database from a
# startup provider, before any app code. Room creates the generated *_Impl class
# through its no-argument constructor by reflection, but the rule Room ships
# keeps only the class. R8 then strips the constructor and every launch dies
# with NoSuchMethodException: WorkDatabase_Impl.<init>.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
