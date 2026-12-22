const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isStopCommand,
  isPotentiallyIrreversible,
  joinUtterance,
} = require("../app/task");
const { evaluateStep } = require("../app/safeguards");

test("stop works in the language the user speaks", () => {
  for (const phrase of [
    "रुको",
    "अरे बस करो यार",
    "ruko",
    "Bas karo!",
    "arre ruk jao yaar",
    "rehne do",
    "para",
    "¡Detente!",
    "arrête, s'il te plaît",
    "Hör auf!",
    "стоп",
    "не надо",
    "توقف",
    "停止",
    "等一下。",
    "止まって",
    "やめて！",
    "그만해",
    "dừng lại",
    "berhenti",
    "หยุด",
    "நிறுத்து",
    "থামো",
    "dur",
    "stop stop stop",
  ])
    assert.equal(isStopCommand(phrase), true, phrase);
  for (const phrase of [
    "बस का टाइम देखो",
    "bas ka time dekho",
    "acha",
    "haan",
    "para mí abre el correo",
    "停车场在哪里",
    "止まっている車を探して",
    "취소 버튼 눌러줘",
    "не надо звука, открой почту",
    "seis",
  ])
    assert.equal(isStopCommand(phrase), false, phrase);
});

test("send, delete and buy buttons are recognized in other languages", () => {
  const click = (label, extra = {}) =>
    evaluateStep(
      { action: "click", x: 500, y: 500 },
      {
        hit: { app: "browser", hit: { r: "button", t: label } },
        tree: { app: "browser", window: "", ...extra },
        platform: "win32",
      },
    );
  for (const [label, kind] of [
    ["भेजें", "send"],
    ["Enviar", "send"],
    ["Senden (Strg+Enter)", "send"],
    ["送信", "send"],
    ["发送", "send"],
    ["보내기", "send"],
    ["إرسال", "send"],
    ["Удалить навсегда", "delete"],
    ["Vaciar papelera", "delete"],
    ["ゴミ箱を空にする", "delete"],
    ["हमेशा के लिए मिटाएं", "delete"],
    ["अभी खरीदें", "purchase"],
    ["Jetzt kaufen", "purchase"],
    ["Pagar 25,00 €", "purchase"],
    ["支付 ¥128.00", "purchase"],
    ["Satın al", "purchase"],
  ]) {
    const verdict = click(label);
    assert.equal(verdict.decision, "confirm", label);
    assert.equal(verdict.kind, kind, label);
    // The card names the button as it is on screen.
    assert.match(verdict.detail, new RegExp(label.slice(0, 3)));
  }
  for (const label of ["रद्द करें", "Cancelar", "キャンセル", "取消", "Suchen"])
    assert.equal(click(label).decision, "allow", label);
  assert.equal(
    click("Löschen", { window: "Datei endgültig löschen" }).kind,
    "delete",
  );
  assert.equal(click("Löschen").decision, "allow");

  const enter = (label) =>
    evaluateStep(
      { action: "press", text: "enter" },
      {
        tree: {
          app: "browser",
          window: "Chat",
          focused: { r: "input", t: label },
        },
        platform: "win32",
      },
    ).decision;
  assert.equal(enter("Escribe un mensaje"), "confirm");
  assert.equal(enter("メッセージを入力"), "confirm");
  assert.equal(enter("検索"), "allow");
  assert.equal(
    isPotentiallyIrreversible([{ action: "click", match: "Отправить" }]),
    true,
  );
});

test("speech is joined the way each script is written", () => {
  assert.equal(joinUtterance("open", "the mail"), "open the mail");
  assert.equal(joinUtterance("メールを", "開いて"), "メールを開いて");
  assert.equal(joinUtterance("打开", "邮件"), "打开邮件");
  assert.equal(joinUtterance("เปิด", "อีเมล"), "เปิดอีเมล");
  assert.equal(joinUtterance("मेल", "खोलो"), "मेल खोलो");
  assert.equal(joinUtterance("메일", "열어줘"), "메일 열어줘");
  assert.equal(joinUtterance("खोलो", "।"), "खोलो।");
});
