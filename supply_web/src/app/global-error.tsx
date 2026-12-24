"use client";

/** The last resort, when even the layout failed: no styles, no dictionary, both languages. */
export default function GlobalError() {
  return (
    <html lang="ar" dir="rtl">
      <body style={{ fontFamily: "system-ui, Tahoma, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0, textAlign: "center" }}>
        <main>
          <h1>تعذّر تشغيل التطبيق</h1>
          <p>حدث خطأ غير متوقع. أعد تحميل الصفحة، وإن تكرر أبلغ مدير النظام.</p>
          <p dir="ltr" lang="en">Something went wrong. Reload the page.</p>
          <button onClick={() => window.location.reload()} style={{ padding: "10px 24px", fontSize: 16 }}>إعادة التحميل · Reload</button>
        </main>
      </body>
    </html>
  );
}
