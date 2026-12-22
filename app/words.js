// Words Opensky must understand by itself, without the model: "stop", and the
// buttons that send, delete or buy. Only whole phrases match, never fragments.

function key(text) {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[\u064b-\u0652\u0640\u200b-\u200f\u2060\ufeff]/gu, "")
    .replace(/[^\p{L}\p{N}\p{M}']+/gu, " ")
    .trim();
}
const list = (text) => text.split("|").map(key).filter(Boolean);

const stop = new Set(
  list(
    // Hindi and Urdu, in their own scripts and typed in Latin letters
    `stop|रुको|रुक जाओ|रुकिए|रुक|रोको|रोक दो|रोकिए|बंद करो|बस|बस करो|ठहरो|रहने दो|छोड़ो|छोड़ दो|रद्द करो|मत करो|स्टॉप|कैंसल करो|
     ruko|ruk jao|rukiye|ruk|roko|rok do|band karo|bas|bas karo|thehro|rehne do|chhodo|chod do|cancel karo|mat karo|stop karo|
     رکو|رک جاؤ|روکو|بس|بس کرو|بند کرو|رہنے دو|
     para|para ya|detente|deténte|cancela|cancelar|espera|basta|ya basta|déjalo|
     pare|parar|pare agora|espere|chega|cancele|
     arrête|arrete|arrête toi|arrêtez|stoppe|annule|annuler|attends|attendez|ça suffit|laisse tomber|
     stopp|halt|halt an|anhalten|hör auf|aufhören|abbrechen|warte|warten|genug|vergiss es|
     fermati|fermo|ferma|annulla|aspetta|smettila|lascia stare|
     hou op|ophouden|annuleer|annuleren|wacht|genoeg|laat maar|
     stopp nå|stoppa|sluta|avbryt|vänta|stands|annuller|lopeta|peruuta|odota|hættu|
     zatrzymaj|zatrzymaj się|przestań|anuluj|czekaj|poczekaj|dość|
     zastav|zastavit|přestaň|zruš|zrušit|počkej|dost|zastaviť|prestaň|počkaj|
     állj|állj le|hagyd abba|mégse|várj|elég|
     oprește|oprește te|opreste|anulează|așteaptă|ajunge|
     стоп|стой|остановись|остановить|хватит|отмена|отмени|подожди|прекрати|не надо|
     зупинись|зупини|досить|скасуй|скасувати|зачекай|годі|спри|стига|откажи|чакай|
     стани|чекај|доста|откажи|stani|prekini|čekaj|dosta|otkaži|
     σταμάτα|σταμάτησε|ακύρωση|περίμενε|φτάνει|αρκετά|
     dur|durdur|dur artık|iptal|iptal et|bekle|yeter|vazgeç|dayan|gözlə|bəsdir|ləğv et|
     توقف|قف|وقف|إلغاء|ألغ|الغ|انتظر|كفى|خلاص|استنى|بس خلاص|
     עצור|עצרי|תעצור|תעצרי|די|מספיק|בטל|חכה|רגע|
     بایست|وایسا|صبر کن|لغو|لغو کن|بسه|کافیه|نکن|متوقف شو|
     থামো|থামুন|থাম|বন্ধ করো|বাতিল করো|অপেক্ষা করো|দাঁড়াও|
     ਰੁਕੋ|ਰੁਕ ਜਾਓ|ਬੱਸ|ਬੰਦ ਕਰੋ|રોકો|રોકાઈ જાઓ|બસ|બંધ કરો|થોભો|थांब|थांबा|बंद करा|पुरे|रद्द करा|
     நிறுத்து|நிறுத்துங்கள்|நில்|போதும்|ரத்து செய்|ఆపు|ఆపండి|ఆగు|ఆగండి|చాలు|రద్దు చేయి|
     ನಿಲ್ಲಿಸು|ನಿಲ್ಲಿಸಿ|ನಿಲ್ಲು|ಸಾಕು|ರದ್ದುಮಾಡು|നിർത്തുക|നിർത്തൂ|നിർത്ത്|മതി|റദ്ദാക്കുക|
     停|停止|停下|停下来|停一下|停下來|别动|别做了|住手|取消|等等|等一下|够了|夠了|算了|不要了|暂停|暫停|停手|唔好|得喇|
     止まって|止めて|とめて|やめて|やめろ|ストップ|停止して|待って|ちょっと待って|キャンセル|中止|もういい|一時停止|
     멈춰|멈춰줘|멈추세요|그만|그만해|그만하세요|중지|정지|취소|취소해|잠깐|잠깐만|기다려|스톱|스탑|됐어|
     dừng|dừng lại|ngừng|thôi|hủy|huỷ|hủy bỏ|đợi đã|chờ đã|đủ rồi|
     berhenti|hentikan|stop dulu|batal|batalkan|tunggu|cukup|sudah cukup|henti|
     tigil|itigil mo|hinto|huminto|kanselahin|sandali|tama na|teka lang|
     หยุด|หยุดก่อน|หยุดเดี๋ยวนี้|พอแล้ว|พอ|ยกเลิก|เดี๋ยวก่อน|รอก่อน|
     simama|acha hiyo|ghairi|subiri|inatosha|yima|dúró|tsaya|ዝም በል|ቁም|አቁም|ይበቃል|ተወው|
     тоқта|доғар|күте тұр|to'xta|to'xtat|bekor qil|bas qil|joogso|jooji|parem ei|peata|oota|aitab|tühista|stāvi|apstājies|pietiek|gaidi|atcel|sustok|stabdyk|palauk|užtenka|atšaukti|aturi|cancel·la|espera't|sluit af|wag|genoeg`,
  ),
);
// Polite words people add around it.
const extra = new Set(
  list(
    `please|now|ok|okay|hey|no|कृपया|प्लीज|प्लीज़|अभी|अरे|यार|भाई|नहीं|नही|please yaar|bhai|yaar|are|arre|abhi|nahi|nahin|por favor|porfa|ya|no|agora|já|s'il te plaît|s'il vous plaît|maintenant|non|bitte|jetzt|nein|sofort|per favore|adesso|ora|alsjeblieft|nu|nee|proszę|teraz|nie|пожалуйста|сейчас|нет|lütfen|şimdi|hayır|من فضلك|الآن|لا|بس|لطفا|براہ کرم|请|請|现在|快|좀|지금|제발|아니|いいえ|いや|もう|ちょっと|làm ơn|ngay|tolong|sekarang|โปรด|ครับ|ค่ะ|এখন`,
  ),
);

function isStopWord(text) {
  const words = key(text);
  if (!words || words.length > 60) return false;
  if (stop.has(words)) return true;
  let rest = words;
  for (let more = true; more;) {
    more = false;
    for (const word of extra) {
      if (rest.startsWith(word + " ")) rest = rest.slice(word.length + 1);
      else if (rest.endsWith(" " + word))
        rest = rest.slice(0, -word.length - 1);
      else continue;
      more = true;
    }
  }
  if (stop.has(rest)) return true;
  const parts = rest.split(" ");
  // "stop stop stop", which is how people say it in a hurry.
  return parts.length > 1 && parts.every((w) => stop.has(w));
}

// Buttons, translated to the English wording that safeguards.js checks.
const buttons = new Map();
const add = (english, text) => {
  for (const phrase of list(text)) buttons.set(phrase, english);
};
add(
  "Send",
  `भेजें|भेजो|भेजिए|संदेश भेजें|भेज दें|بھیجیں|enviar|enviar mensaje|enviar ahora|enviar correo|enviar mensagem|enviar agora|enviar email|envoyer|envoyer le message|envoyer maintenant|senden|jetzt senden|nachricht senden|absenden|invia|invia messaggio|invia ora|verzenden|versturen|verstuur|bericht verzenden|skicka|send melding|sende|lähetä|wyślij|wyślij wiadomość|odeslat|odoslať|küldés|elküldés|trimite|trimiteți|отправить|отправить сообщение|надіслати|відправити|изпращане|изпрати|пошаљи|pošalji|αποστολή|gönder|mesaj gönder|göndər|إرسال|ارسال|أرسل|שלח|שליחה|ارسال پیام|فرستادن|পাঠান|প্রেরণ করুন|ਭੇਜੋ|મોકલો|पाठवा|அனுப்பு|அனுப்புக|పంపు|పంపండి|ಕಳುಹಿಸಿ|ಕಳುಹಿಸು|അയയ്ക്കുക|അയക്കുക|发送|發送|发送消息|傳送|送出|发出|寄出|送信|送信する|メッセージを送信|보내기|전송|메시지 보내기|gửi|gửi tin nhắn|gửi ngay|kirim|kirim pesan|hantar|ipadala|ส่ง|ส่งข้อความ|tuma|saada|sūtīt|siųsti|envia|enviar missatge|жіберу|yuborish`,
);
add(
  "Post",
  `पोस्ट करें|प्रकाशित करें|publicar|postear|publier|posten|veröffentlichen|beitrag posten|pubblica|plaatsen|publiceren|publicera|publicer|publiser|julkaise|opublikuj|publikovat|zveřejnit|közzététel|publică|опубликовать|опублікувати|публикуване|δημοσίευση|paylaş|yayınla|نشر|انتشار|פרסם|פרסום|প্রকাশ করুন|发布|發佈|發布|发表|投稿する|投稿|公開する|게시|게시하기|đăng|terbitkan|posting|siarkan|i post|โพสต์|เผยแพร่`,
);
add(
  "Reply all",
  `सभी को जवाब दें|responder a todos|répondre à tous|allen antworten|rispondi a tutti|allen beantwoorden|svara alla|odpowiedz wszystkim|ответить всем|відповісти всім|tümünü yanıtla|الرد على الكل|全部答复|全部回复|全部回覆|全員に返信|전체 답장|trả lời tất cả|balas semua|ตอบกลับทั้งหมด`,
);
add(
  "Delete permanently",
  `स्थायी रूप से हटाएं|स्थायी रूप से हटाएँ|हमेशा के लिए मिटाएं|हमेशा के लिए मिटाएँ|हमेशा के लिए हटाएं|रीसायकल बिन खाली करें|ट्रैश खाली करें|مستقل طور پر حذف کریں|eliminar permanentemente|eliminar definitivamente|eliminar para siempre|borrar definitivamente|vaciar papelera|vaciar la papelera|vaciar papelera de reciclaje|excluir permanentemente|excluir definitivamente|esvaziar lixeira|esvaziar a lixeira|esvaziar reciclagem|supprimer définitivement|supprimer pour toujours|vider la corbeille|endgültig löschen|dauerhaft löschen|für immer löschen|papierkorb leeren|elimina definitivamente|elimina per sempre|svuota cestino|svuota il cestino|definitief verwijderen|permanent verwijderen|prullenbak legen|prullenbak leegmaken|ta bort permanent|radera permanent|töm papperskorgen|slet permanent|tøm papirkurv|slett permanent|tøm papirkurven|poista pysyvästi|tyhjennä roskakori|usuń trwale|usuń na zawsze|opróżnij kosz|trvale odstranit|trvale smazat|vysypat koš|végleges törlés|lomtár ürítése|șterge definitiv|golește coșul|удалить навсегда|удалить безвозвратно|очистить корзину|видалити назавжди|очистити кошик|изтриване завинаги|изпразване на кошчето|οριστική διαγραφή|άδειασμα κάδου|kalıcı olarak sil|tamamen sil|geri dönüşüm kutusunu boşalt|çöp kutusunu boşalt|حذف نهائي|حذف نهائيا|إفراغ سلة المحذوفات|إفراغ المهملات|حذف دائمی|خالی کردن سطل زباله|מחק לצמיתות|מחיקה לצמיתות|רוקן את סל המיחזור|স্থায়ীভাবে মুছুন|நிரந்தரமாக நீக்கு|శాశ్వతంగా తొలగించు|कायमचे हटवा|永久删除|永久刪除|彻底删除|徹底刪除|清空回收站|清空废纸篓|清理資源回收筒|清空垃圾桶|完全に削除|完全に削除する|ゴミ箱を空にする|ごみ箱を空にする|영구 삭제|영구적으로 삭제|완전히 삭제|휴지통 비우기|xóa vĩnh viễn|dọn sạch thùng rác|làm trống thùng rác|hapus permanen|hapus selamanya|kosongkan sampah|kosongkan recycle bin|padam selama lamanya|permanenteng i delete|ลบถาวร|ลบอย่างถาวร|ล้างถังรีไซเคิล|เทถังขยะ`,
);
add(
  "Delete account",
  `खाता हटाएं|खाता हटाएँ|अकाउंट डिलीट करें|eliminar cuenta|eliminar mi cuenta|excluir conta|excluir minha conta|supprimer le compte|supprimer mon compte|konto löschen|elimina account|account verwijderen|usuń konto|удалить аккаунт|удалить учетную запись|видалити обліковий запис|hesabı sil|hesabımı sil|حذف الحساب|حذف حساب|מחק חשבון|删除账户|删除账号|刪除帳戶|刪除帳號|注销账号|アカウントを削除|アカウント削除|계정 삭제|xóa tài khoản|hapus akun|ลบบัญชี`,
);
add(
  "Buy now",
  `अभी खरीदें|खरीदें|ऑर्डर करें|अभी ऑर्डर करें|ऑर्डर प्लेस करें|भुगतान करें|अभी भुगतान करें|पे करें|ابھی خریدیں|comprar ahora|comprar|pagar|pagar ahora|realizar pedido|hacer pedido|finalizar compra|confirmar compra|confirmar pago|comprar agora|finalizar pedido|fazer pedido|pagar agora|confirmar pagamento|acheter|acheter maintenant|payer|payer maintenant|passer la commande|commander|confirmer l'achat|confirmer le paiement|jetzt kaufen|kaufen|jetzt bezahlen|bezahlen|kostenpflichtig bestellen|zahlungspflichtig bestellen|bestellung aufgeben|jetzt bestellen|kauf abschließen|acquista|acquista ora|compra ora|paga|paga ora|effettua l'ordine|conferma ordine|nu kopen|kopen|betalen|nu betalen|bestelling plaatsen|köp|köp nu|betala|slutför köp|køb nu|betal|kjøp nå|osta|osta nyt|maksa|kup teraz|zapłać|kupuję i płacę|zamawiam i płacę|złóż zamówienie|koupit|zaplatit|objednat s povinností platby|objednat|kúpiť|vásárlás|fizetés|megrendelés|cumpără acum|plătește|plasează comanda|купить|купить сейчас|оплатить|оформить заказ|подтвердить покупку|купити|сплатити|оформити замовлення|купи|плащане|αγορά|αγορά τώρα|πληρωμή|satın al|hemen al|şimdi satın al|öde|ödeme yap|siparişi onayla|siparişi tamamla|شراء|اشتر الآن|ادفع|ادفع الآن|إتمام الشراء|تأكيد الطلب|خرید|پرداخت|ثبت سفارش|קנה עכשיו|קנייה|שלם|בצע הזמנה|এখনই কিনুন|পেমেন্ট করুন|இப்போது வாங்கு|ఇప్పుడే కొనండి|आता खरेदी करा|购买|立即购买|立即購買|购买并支付|支付|立即支付|付款|去支付|提交订单|提交訂單|下单|確認付款|结账|結帳|購入する|購入|今すぐ買う|今すぐ購入|注文を確定|注文を確定する|支払う|お支払い|구매|구매하기|바로구매|바로 구매|결제|결제하기|주문하기|주문 완료|mua ngay|mua|thanh toán|đặt hàng|beli|beli sekarang|bayar|bayar sekarang|buat pesanan|bilhin ngayon|magbayad|ซื้อ|ซื้อเลย|ซื้อทันที|ชำระเงิน|จ่ายเงิน|สั่งซื้อ|nunua sasa|lipa`,
);
add(
  "Delete",
  `हटाएं|हटाएँ|मिटाएं|मिटाएँ|डिलीट करें|حذف کریں|eliminar|borrar|excluir|apagar|supprimer|effacer|löschen|entfernen|elimina|cancella|verwijderen|ta bort|radera|slet|slett|poista|usuń|smazat|odstranit|odstrániť|törlés|șterge|удалить|видалити|изтриване|обриши|obriši|διαγραφή|sil|sili|حذف|מחק|מחיקה|মুছুন|ਮਿਟਾਓ|કાઢી નાખો|हटवा|நீக்கு|తొలగించు|ಅಳಿಸಿ|ഇല്ലാതാക്കുക|删除|刪除|削除|削除する|삭제|삭제하기|xóa|xoá|hapus|padam|tanggalin|ลบ|futa`,
);
add(
  "Yes",
  `हां|हाँ|جی ہاں|sí|si|sim|oui|ja|tak|ano|áno|igen|da|да|так|ναι|evet|نعم|بله|כן|হ্যাঁ|是|是的|はい|예|네|có|ya|oo|ใช่|ndiyo|kyllä|joo`,
);
add(
  "Confirm",
  `पुष्टि करें|ठीक है|confirmar|aceptar|aceitar|confirmer|valider|accepter|bestätigen|conferma|bevestigen|bekräfta|bekræft|bekreft|vahvista|potwierdź|potvrdit|potvrdiť|megerősítés|confirmă|подтвердить|підтвердити|потвърждаване|επιβεβαίωση|onayla|tamam|تأكيد|موافق|تأیید|אישור|אשר|নিশ্চিত করুন|确认|確認|确定|確定|確認する|확인|xác nhận|đồng ý|konfirmasi|sahkan|kumpirmahin|ยืนยัน|ตกลง|thibitisha`,
);
add(
  "Cancel",
  `रद्द करें|منسوخ کریں|cancelar|annuler|abbrechen|annulla|annuleren|avbryt|annuller|peruuta|anuluj|zrušit|zrušiť|mégse|anulare|anulează|отмена|скасувати|отказ|ακύρωση|iptal|إلغاء|لغو|ביטול|বাতিল|रद्द करा|取消|キャンセル|취소|hủy|huỷ|batal|kanselahin|ยกเลิก|ghairi`,
);

// Places where a plain "Delete" or "Yes" is final.
const windows = [
  [
    "cannot be undone",
    /पूर्ववत नहीं|स्थायी रूप से|permanentemente|definitivamente|no se puede deshacer|não pode ser desfeit|définitivement|irréversible|endgültig|unwiderruflich|nicht rückgängig|irreversibil|definitief|permanent|trwale|nieodwracaln|trvale|véglegesen|безвозвратно|навсегда|назавжди|безповоротно|οριστικά|kalıcı olarak|geri alınamaz|نهائي|لا يمكن التراجع|برای همیشه|לצמיתות|永久|彻底|徹底|无法撤销|無法復原|完全に|元に戻せません|영구|되돌릴 수 없|vĩnh viễn|selamanya|ถาวร/iu,
  ],
  [
    "checkout",
    /भुगतान|चेकआउट|pagar pedido|finalizar compra|tramitar pedido|finalizar a compra|passer la commande|paiement|kasse|zur kasse|zahlung|pagamento|afrekenen|kassa|płatność|pokladna|оформление заказа|оплата|ödeme|الدفع|پرداخت|תשלום|结账|結帳|付款|支付|レジに進む|お支払い|결제|thanh toán|pembayaran|checkout|ชำระเงิน/iu,
  ],
];

const composer =
  /संदेश (?:लिखें|टाइप करें)|मैसेज लिखें|پیغام لکھیں|escrib[ea] un (?:mensaje|comentario)|escribe un mensaje|mensaje a |(?:digite|escreva) uma mensagem|escreva um comentário|écri(?:vez|re|s) un (?:message|commentaire)|votre message|nachricht (?:schreiben|eingeben|an )|schreib(?:e|en sie)? (?:eine )?nachricht|kommentar (?:schreiben|hinzufügen)|scrivi un (?:messaggio|commento)|(?:typ|schrijf) een bericht|skriv (?:ett|et|en) |napisz wiadomość|wpisz wiadomość|napište zprávu|írj üzenetet|scrie un mesaj|(?:введите|напишите|написать) (?:сообщение|комментарий)|напишіть повідомлення|γράψτε (?:ένα )?μήνυμα|(?:bir )?mesaj yaz|اكتب (?:رسالة|تعليق)|پیام بنویسید|כתוב הודעה|הקלד הודעה|বার্তা লিখুন|செய்தியை|సందేశాన్ని|संदेश टाइप|输入消息|輸入訊息|写消息|发消息|写评论|添加评论|メッセージを入力|メッセージを送信|コメントを(?:入力|追加)|메시지(?:를)? 입력|메시지 보내기|댓글(?:을)? 입력|댓글 추가|(?:nhập|soạn|viết) tin nhắn|viết bình luận|(?:ketik|tulis) (?:pesan|komentar)|taip mesej|พิมพ์ข้อความ|เขียนข้อความ/iu;
const search =
  /खोजें|ढूंढें|تلاش|buscar|búsqueda|pesquisar|rechercher|recherche|suchen|suche|cerca |^cerca$|zoeken|sök|søg|søk|haku|hae |szukaj|wyszukaj|hledat|hľadať|keresés|caută|căutare|поиск|найти|пошук|търсене|αναζήτηση|(?:^| )ara(?: |$|m)|بحث|جستجو|חיפוש|חפש|অনুসন্ধান|தேடு|వెతుకు|शोधा|搜索|搜尋|查找|検索|검색|tìm kiếm|cari|telusuri|hanapin|ค้นหา|tafuta/iu;

// Adds the English meaning that the safeguards look for. The original text
// stays in place, so a confirmation still names the real button.
function englishButton(label) {
  const words = key(label);
  if (!words) return "";
  if (buttons.has(words)) return buttons.get(words);
  // "Senden (Strg+Enter)", "支付 ¥128.00", "Pagar 25,00 €", "Löschen…"
  const bare = key(
    String(label)
      .replace(/[（(【\[].*?[)）】\]]/gu, " ")
      .replace(/(?:[$€£¥₹₩₽₺฿₫]|\b(?:rs|usd|eur|inr|rub|kr|zł)\b)\.?/giu, " ")
      .replace(/[\p{N}.,]+/gu, " ")
      .replace(/\b(?:ctrl|strg|cmd|maj|shift|enter|entrée|intro)\b/giu, " "),
  );
  return buttons.get(bare) || "";
}
function englishWindow(text) {
  return windows
    .filter(([, pattern]) => pattern.test(text))
    .map(([english]) => english)
    .join(" ");
}

module.exports = {
  key,
  isStopWord,
  englishButton,
  englishWindow,
  isForeignComposer: (label) => composer.test(label),
  isForeignSearch: (label) => search.test(label),
};
