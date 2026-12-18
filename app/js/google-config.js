/* ==========================================================================
   Youmy — Google sign-in configuration (THE ONLY place to fill)
   --------------------------------------------------------------------------
   Mohamed creates ONE "Desktop app" OAuth client in Google Cloud Console
   (see dist/GOOGLE-SETUP-AR.md) and sends Muse the Client ID + secret.
   Muse pastes them here once and rebuilds — Mohamed never sees them again.
   The same Desktop client serves Windows AND Android (both use the
   loopback redirect http://127.0.0.1:<port>, which Google allows for
   Desktop clients on any port). For Desktop clients Google treats the
   "secret" as not confidential (it ships inside every installed copy).
   ========================================================================== */
window.YOUMY_GOOGLE = {
  clientId: '',     // e.g. '123456789012-abc123.apps.googleusercontent.com'
  clientSecret: ''  // e.g. 'GOCSPX-...'
};
