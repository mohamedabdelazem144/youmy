package com.mohamedabdo.youmy;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Minimal FileProvider replacement (no androidx in this project): serves
 * exactly one file — the downloaded update APK at
 * cacheDir/updates/Youmy.apk — to the system installer via a content://
 * URI with a per-intent read grant. Declared exported=false with
 * grantUriPermissions=true; every other path is refused.
 */
public class YoumyFileProvider extends ContentProvider {

    static final String AUTHORITY = "com.mohamedabdo.youmy.fileprovider";
    private static final String APK_MIME =
            "application/vnd.android.package-archive";

    static Uri uriForUpdateApk() {
        return Uri.parse("content://" + AUTHORITY + "/updates/Youmy.apk");
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    /** The update APK file, or null for any other URI / missing file. */
    private File updateApkFile(Uri uri) {
        if (getContext() == null || uri == null
                || !AUTHORITY.equals(uri.getAuthority())
                || !"/updates/Youmy.apk".equals(uri.getPath())) {
            return null;
        }
        try {
            File dir = new File(getContext().getCacheDir(), "updates");
            File file = new File(dir, "Youmy.apk");
            // Canonical-path guard: never serve anything outside updates/.
            String dirPath = dir.getCanonicalPath();
            String filePath = file.getCanonicalPath();
            if (!filePath.startsWith(dirPath + File.separator)) return null;
            return file.isFile() ? file : null;
        } catch (Exception e) {
            return null;
        }
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode)
            throws FileNotFoundException {
        if (mode != null && !mode.startsWith("r")) {
            throw new FileNotFoundException("read-only provider");
        }
        File file = updateApkFile(uri);
        if (file == null) throw new FileNotFoundException(uri.toString());
        return ParcelFileDescriptor.open(
                file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        return updateApkFile(uri) != null ? APK_MIME : null;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection,
                        String[] selectionArgs, String sortOrder) {
        File file = updateApkFile(uri);
        if (file == null) return null;
        MatrixCursor cursor = new MatrixCursor(new String[]{
                OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
        cursor.addRow(new Object[]{file.getName(), file.length()});
        return cursor;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("read-only provider");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection,
                      String[] selectionArgs) {
        throw new UnsupportedOperationException("read-only provider");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("read-only provider");
    }
}
