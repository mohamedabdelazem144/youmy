@echo off
chcp 65001 >nul
REM ============================================================
REM  يومي | Youmy — بناء نسخة الويندوز بضغطة واحدة
REM  شغّل الملف ده على اللاب بتاعك (Windows) وهيعمل كل حاجة:
REM  1) ينزّل الأدوات اللازمة (أول مرة بس، محتاج نت)
REM  2) ينسخ واجهة البرنامج (app) جوه نسخة الويندوز
REM  3) يبني ملفين في فولدر dist:
REM     - Youmy-portable-*.exe  (يشتغل على طول من غير تثبيت)
REM     - Youmy-*-x64.exe       (مثبّت عادي بأيقونة على سطح المكتب)
REM  الشرط الوحيد: Node.js متثبت على الجهاز (من nodejs.org)
REM ============================================================

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [خطأ] Node.js مش متثبت على الجهاز.
  echo نزّله من https://nodejs.org وثبّته، وبعدين شغّل الملف ده تاني.
  echo.
  pause
  exit /b 1
)

echo.
echo === الخطوة 1: تنزيل الأدوات (npm install) ===
echo أول مرة ممكن تاخد كام دقيقة حسب النت...
call npm install
if errorlevel 1 (
  echo.
  echo [خطأ] npm install فشل. اتأكد إن النت شغال وحاول تاني.
  pause
  exit /b 1
)

echo.
echo === الخطوة 2: بناء البرنامج (npm run dist) ===
call npm run dist
if errorlevel 1 (
  echo.
  echo [خطأ] البناء فشل. صوّر رسالة الخطأ وابعتها لـ Muse.
  pause
  exit /b 1
)

echo.
echo ============================================================
echo  خلصنا! افتح فولدر dist وهتلاقي:
echo    Youmy-portable-*.exe  ^<- شغّله على طول من غير تثبيت
echo    Youmy-*-x64.exe       ^<- أو ثبّته عادي وهيعمل أيقونة
echo  لو ويندوز طلّع تحذير SmartScreen: دوس More info ثم Run anyway
echo ============================================================
echo.
start "" "%~dp0dist"
pause
