import type { Locale } from '@iipark/protocol'

// Native-only labels that are not part of the original 254 messages.
type NativeLabels = {
  file: string
  services: string
  pasteAndMatchStyle: string
  delete: string
  startSpeaking: string
  stopSpeaking: string
  source: string
  destination: string
  verify: string
  install: string
  briefing: string
}

export const nativeLabels: Record<Locale, NativeLabels> = {
  'en': {
    file: 'File',
    services: 'Services',
    pasteAndMatchStyle: 'Paste and Match Style',
    delete: 'Delete',
    startSpeaking: 'Start Speaking',
    stopSpeaking: 'Stop Speaking',
    source: 'Source',
    destination: 'Destination',
    verify: 'After installation, the CLI will be checked and enabled if verified. Sign in separately.',
    install: 'Install and enable',
    briefing: 'An employee is waiting to brief you in reception.'
  },
  'zh-CN': {
    file: '文件',
    services: '服务',
    pasteAndMatchStyle: '粘贴并匹配样式',
    delete: '删除',
    startSpeaking: '开始朗读',
    stopSpeaking: '停止朗读',
    source: '安装来源',
    destination: '园区目标',
    verify: '安装后将重新检测，通过后自动启用。登录需另行完成。',
    install: '安装并启用',
    briefing: '有员工在接见区等你听取汇报。'
  },
  'zh-TW': {
    file: '檔案',
    services: '服務',
    pasteAndMatchStyle: '貼上並符合樣式',
    delete: '刪除',
    startSpeaking: '開始朗讀',
    stopSpeaking: '停止朗讀',
    source: '安裝來源',
    destination: '安裝位置',
    verify: '安裝後會重新檢查，通過後自動啟用。請另行登入。',
    install: '安裝並啟用',
    briefing: '有員工在接見區等你聽取報告。'
  },
  'ja': {
    file: 'ファイル',
    services: 'サービス',
    pasteAndMatchStyle: 'ペーストしてスタイルを合わせる',
    delete: '削除',
    startSpeaking: '読み上げを開始',
    stopSpeaking: '読み上げを停止',
    source: '入手元',
    destination: 'インストール先',
    verify: 'インストール後に再検査し、確認できたら有効にします。ログインは別途必要です。',
    install: 'インストールして有効化',
    briefing: '受付で社員が報告を待っています。'
  },
  'ko': {
    file: '파일',
    services: '서비스',
    pasteAndMatchStyle: '붙여넣고 스타일 일치',
    delete: '삭제',
    startSpeaking: '읽기 시작',
    stopSpeaking: '읽기 중단',
    source: '설치 출처',
    destination: '설치 위치',
    verify: '설치 후 다시 검사하여 통과하면 자동으로 활성화합니다. 별도로 로그인하세요.',
    install: '설치 및 활성화',
    briefing: '직원이 접견실에서 보고를 기다리고 있습니다.'
  },
  'es': {
    file: 'Archivo',
    services: 'Servicios',
    pasteAndMatchStyle: 'Pegar con el mismo estilo',
    delete: 'Eliminar',
    startSpeaking: 'Iniciar lectura',
    stopSpeaking: 'Detener lectura',
    source: 'Origen',
    destination: 'Destino',
    verify: 'Tras la instalación se comprobará la CLI y se activará si supera la prueba. Inicia sesión por separado.',
    install: 'Instalar y activar',
    briefing: 'Un empleado espera en recepción para informarte.'
  },
  'pt-BR': {
    file: 'Arquivo',
    services: 'Serviços',
    pasteAndMatchStyle: 'Colar com o mesmo estilo',
    delete: 'Apagar',
    startSpeaking: 'Iniciar leitura',
    stopSpeaking: 'Parar leitura',
    source: 'Origem',
    destination: 'Destino',
    verify: 'Após a instalação, a CLI será verificada e ativada se aprovada. Entre na conta separadamente.',
    install: 'Instalar e ativar',
    briefing: 'Um funcionário aguarda na recepção para apresentar um relatório.'
  },
  'fr': {
    file: 'Fichier',
    services: 'Services',
    pasteAndMatchStyle: 'Coller et adapter le style',
    delete: 'Supprimer',
    startSpeaking: 'Commencer la lecture',
    stopSpeaking: 'Arrêter la lecture',
    source: 'Source',
    destination: 'Destination',
    verify: 'Après installation, la CLI sera vérifiée et activée si le contrôle réussit. Connectez-vous séparément.',
    install: 'Installer et activer',
    briefing: 'Un membre du personnel vous attend à l’accueil pour faire le point.'
  },
  'de': {
    file: 'Datei',
    services: 'Dienste',
    pasteAndMatchStyle: 'Einsetzen und Stil anpassen',
    delete: 'Löschen',
    startSpeaking: 'Vorlesen starten',
    stopSpeaking: 'Vorlesen beenden',
    source: 'Quelle',
    destination: 'Ziel',
    verify: 'Nach der Installation wird die CLI geprüft und bei Erfolg aktiviert. Die Anmeldung erfolgt separat.',
    install: 'Installieren und aktivieren',
    briefing: 'Am Empfang wartet jemand aus dem Team auf ein Gespräch zur Berichterstattung.'
  },
  'it': {
    file: 'File',
    services: 'Servizi',
    pasteAndMatchStyle: 'Incolla e adatta lo stile',
    delete: 'Elimina',
    startSpeaking: 'Inizia lettura',
    stopSpeaking: 'Interrompi lettura',
    source: 'Origine',
    destination: 'Destinazione',
    verify: 'Dopo l’installazione la CLI sarà verificata e attivata in caso di esito positivo. Accedi separatamente.',
    install: 'Installa e attiva',
    briefing: 'Un dipendente ti aspetta alla reception per riferirti novità.'
  },
  'ru': {
    file: 'Файл',
    services: 'Службы',
    pasteAndMatchStyle: 'Вставить с согласованием стиля',
    delete: 'Удалить',
    startSpeaking: 'Начать чтение',
    stopSpeaking: 'Остановить чтение',
    source: 'Источник',
    destination: 'Место установки',
    verify: 'После установки CLI пройдёт проверку и при успехе включится автоматически. Войдите отдельно.',
    install: 'Установить и включить',
    briefing: 'Сотрудник ждёт в приёмной, чтобы доложить вам.'
  },
  'ar': {
    file: 'ملف',
    services: 'الخدمات',
    pasteAndMatchStyle: 'لصق ومطابقة النمط',
    delete: 'حذف',
    startSpeaking: 'بدء القراءة',
    stopSpeaking: 'إيقاف القراءة',
    source: 'المصدر',
    destination: 'الوجهة',
    verify: 'بعد التثبيت ستُفحص واجهة الأوامر وتُفعّل عند نجاح الفحص. سجّل الدخول بشكل منفصل.',
    install: 'تثبيت وتفعيل',
    briefing: 'ينتظر موظف في الاستقبال لتقديم تقريره إليك.'
  },
  'hi': {
    file: 'फ़ाइल',
    services: 'सेवाएँ',
    pasteAndMatchStyle: 'शैली मिलाकर चिपकाएँ',
    delete: 'हटाएँ',
    startSpeaking: 'पढ़ना शुरू करें',
    stopSpeaking: 'पढ़ना रोकें',
    source: 'स्रोत',
    destination: 'गंतव्य',
    verify: 'इंस्टॉल के बाद जाँच सफल होने पर CLI अपने आप चालू होगा। अलग से साइन इन करें।',
    install: 'इंस्टॉल करके चालू करें',
    briefing: 'एक कर्मचारी रिपोर्ट देने के लिए स्वागत कक्ष में आपकी प्रतीक्षा कर रहा है।'
  },
  'id': {
    file: 'Berkas',
    services: 'Layanan',
    pasteAndMatchStyle: 'Tempel dan sesuaikan gaya',
    delete: 'Hapus',
    startSpeaking: 'Mulai membaca',
    stopSpeaking: 'Berhenti membaca',
    source: 'Sumber',
    destination: 'Tujuan',
    verify: 'Setelah dipasang, CLI diperiksa dan diaktifkan jika lolos. Masuk secara terpisah.',
    install: 'Pasang dan aktifkan',
    briefing: 'Seorang karyawan menunggu di ruang penerimaan untuk menyampaikan laporan.'
  },
  'ms': {
    file: 'Fail',
    services: 'Perkhidmatan',
    pasteAndMatchStyle: 'Tampal dan padankan gaya',
    delete: 'Padam',
    startSpeaking: 'Mulakan bacaan',
    stopSpeaking: 'Hentikan bacaan',
    source: 'Sumber',
    destination: 'Destinasi',
    verify: 'Selepas pemasangan, CLI akan disemak dan didayakan jika lulus. Log masuk secara berasingan.',
    install: 'Pasang dan dayakan',
    briefing: 'Seorang pekerja menunggu di ruang penerimaan untuk menyampaikan laporan.'
  },
  'vi': {
    file: 'Tệp',
    services: 'Dịch vụ',
    pasteAndMatchStyle: 'Dán và khớp kiểu',
    delete: 'Xóa',
    startSpeaking: 'Bắt đầu đọc',
    stopSpeaking: 'Dừng đọc',
    source: 'Nguồn',
    destination: 'Đích',
    verify: 'Sau khi cài, CLI sẽ được kiểm tra và bật nếu đạt. Bạn cần đăng nhập riêng.',
    install: 'Cài và bật',
    briefing: 'Một nhân viên đang chờ báo cáo với bạn ở khu tiếp đón.'
  },
  'th': {
    file: 'ไฟล์',
    services: 'บริการ',
    pasteAndMatchStyle: 'วางและปรับรูปแบบให้ตรงกัน',
    delete: 'ลบ',
    startSpeaking: 'เริ่มอ่าน',
    stopSpeaking: 'หยุดอ่าน',
    source: 'แหล่งที่มา',
    destination: 'ปลายทาง',
    verify: 'หลังติดตั้งจะตรวจสอบ CLI และเปิดใช้งานหากผ่าน โปรดเข้าสู่ระบบแยกต่างหาก',
    install: 'ติดตั้งและเปิดใช้งาน',
    briefing: 'พนักงานรอรายงานคุณอยู่ที่จุดต้อนรับ'
  },
  'tr': {
    file: 'Dosya',
    services: 'Servisler',
    pasteAndMatchStyle: 'Yapıştır ve stili eşleştir',
    delete: 'Sil',
    startSpeaking: 'Sesli okumayı başlat',
    stopSpeaking: 'Sesli okumayı durdur',
    source: 'Kaynak',
    destination: 'Hedef',
    verify: 'Kurulumdan sonra CLI denetlenir ve başarılı olursa etkinleştirilir. Oturumu ayrıca açın.',
    install: 'Kur ve etkinleştir',
    briefing: 'Bir çalışan size bilgi vermek için resepsiyonda bekliyor.'
  },
  'nl': {
    file: 'Bestand',
    services: 'Voorzieningen',
    pasteAndMatchStyle: 'Plak en pas stijl aan',
    delete: 'Verwijder',
    startSpeaking: 'Begin met voorlezen',
    stopSpeaking: 'Stop met voorlezen',
    source: 'Bron',
    destination: 'Doel',
    verify: 'Na installatie wordt de CLI gecontroleerd en bij succes ingeschakeld. Meld je apart aan.',
    install: 'Installeer en schakel in',
    briefing: 'Een medewerker wacht bij de receptie om verslag uit te brengen.'
  },
  'pl': {
    file: 'Plik',
    services: 'Usługi',
    pasteAndMatchStyle: 'Wklej i dopasuj styl',
    delete: 'Usuń',
    startSpeaking: 'Rozpocznij czytanie',
    stopSpeaking: 'Zatrzymaj czytanie',
    source: 'Źródło',
    destination: 'Cel',
    verify: 'Po instalacji CLI zostanie sprawdzone i włączone po pomyślnej weryfikacji. Zaloguj się oddzielnie.',
    install: 'Zainstaluj i włącz',
    briefing: 'Pracownik czeka w recepcji, by złożyć raport.'
  },
  'uk': {
    file: 'Файл',
    services: 'Служби',
    pasteAndMatchStyle: 'Вставити з узгодженням стилю',
    delete: 'Видалити',
    startSpeaking: 'Почати читання',
    stopSpeaking: 'Зупинити читання',
    source: 'Джерело',
    destination: 'Місце встановлення',
    verify: 'Після встановлення CLI буде перевірено й увімкнено в разі успіху. Увійдіть окремо.',
    install: 'Встановити й увімкнути',
    briefing: 'Працівник чекає в приймальні, щоб звітувати вам.'
  },
  'he': {
    file: 'קובץ',
    services: 'שירותים',
    pasteAndMatchStyle: 'הדבקה והתאמת סגנון',
    delete: 'מחיקה',
    startSpeaking: 'התחלת הקראה',
    stopSpeaking: 'הפסקת הקראה',
    source: 'מקור',
    destination: 'יעד',
    verify: 'לאחר ההתקנה ייבדק ה־CLI ויופעל אם הבדיקה תצליח. יש להיכנס בנפרד.',
    install: 'התקנה והפעלה',
    briefing: 'עובד ממתין בקבלה כדי לדווח לך.'
  },
  'bn': {
    file: 'ফাইল',
    services: 'পরিষেবা',
    pasteAndMatchStyle: 'শৈলী মিলিয়ে পেস্ট করুন',
    delete: 'মুছুন',
    startSpeaking: 'পড়া শুরু করুন',
    stopSpeaking: 'পড়া থামান',
    source: 'উৎস',
    destination: 'গন্তব্য',
    verify: 'ইনস্টলের পর যাচাই সফল হলে CLI চালু হবে। আলাদাভাবে সাইন ইন করুন।',
    install: 'ইনস্টল করে চালু করুন',
    briefing: 'একজন কর্মী অভ্যর্থনা কক্ষে আপনাকে রিপোর্ট দেওয়ার অপেক্ষায় আছেন।'
  },
  'ur': {
    file: 'فائل',
    services: 'خدمات',
    pasteAndMatchStyle: 'انداز ملا کر چسپاں کریں',
    delete: 'حذف کریں',
    startSpeaking: 'پڑھنا شروع کریں',
    stopSpeaking: 'پڑھنا روکیں',
    source: 'ماخذ',
    destination: 'منزل',
    verify: 'تنصیب کے بعد جانچ کامیاب ہونے پر CLI فعال ہوگا۔ الگ سے سائن ان کریں۔',
    install: 'نصب اور فعال کریں',
    briefing: 'ایک ملازم آپ کو رپورٹ دینے کے لیے استقبالیے میں منتظر ہے۔'
  },
  'fa': {
    file: 'فایل',
    services: 'خدمات',
    pasteAndMatchStyle: 'جای‌گذاری با تطبیق سبک',
    delete: 'حذف',
    startSpeaking: 'شروع خواندن',
    stopSpeaking: 'توقف خواندن',
    source: 'منبع',
    destination: 'مقصد',
    verify: 'پس از نصب، رابط خط فرمان بررسی و در صورت موفقیت فعال می‌شود. ورود جداگانه لازم است.',
    install: 'نصب و فعال‌سازی',
    briefing: 'کارمندی در پذیرش منتظر ارائهٔ گزارش به شماست.'
  },
  'fil': {
    file: 'Talaksan',
    services: 'Mga serbisyo',
    pasteAndMatchStyle: 'Idikit at itugma ang estilo',
    delete: 'Burahin',
    startSpeaking: 'Simulang basahin',
    stopSpeaking: 'Ihinto ang pagbabasa',
    source: 'Pinagmulan',
    destination: 'Patutunguhan',
    verify: 'Pagkatapos i-install, susuriin ang CLI at ia-activate kung pumasa. Mag-sign in nang hiwalay.',
    install: 'I-install at i-activate',
    briefing: 'May empleyadong naghihintay sa tanggapan para mag-ulat sa iyo.'
  },
}
