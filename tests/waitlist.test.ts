// The sign-up list: the spreadsheet guard, pasted emails, and the status of each row.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { csvCell, waitlistCsv } from "../src/shared/csv";
import { isEmail, parseEmails } from "../src/shared/emails";
import { carriesMailState, inviteNote, joinStatus, mailLanguages, showsMailColumn, waitlistCounts, type Invite, type InviteAnswer, type InviteMail, type Signup } from "../src/shared/waitlist";
import { CSV_HEAD, LABELS, label, labels } from "../src/i18n/labels";
import { bytes, t } from "../src/i18n";
import { zh } from "../src/i18n/zh";
import { en } from "../src/i18n/en";
import { ROOT } from "./helpers";

const signup = (email: string, more: Partial<Signup> = {}): Signup => ({
  id: 1, email, lang: "en", storage: "readwise,other", storage_other: "Pinboard", sources: "hn,rss", sources_other: "",
  assistant: "claude", mode: "own-assistant", note: "", created_at: "2026-11-24T09:12:00.000Z", invited_at: null, ...more,
});
const invitation = (email: string, joined = false): Invite => ({
  email, invited_at: "2026-11-24T10:00:00.000Z", joined_at: joined ? "2026-11-24T11:00:00.000Z" : null, user_id: joined ? "usr_1" : null,
});

describe("spreadsheet guard", () => {
  it("puts a quote in front of a cell a spreadsheet would run as a formula", () => {
    expect(csvCell("=1+1")).toBe(`"'=1+1"`);
    expect(csvCell("+SUM(A1)")).toBe(`"'+SUM(A1)"`);
    expect(csvCell("-2")).toBe(`"'-2"`);
    expect(csvCell("@cmd")).toBe(`"'@cmd"`);
    expect(csvCell('=HYPERLINK("https://example.com","x")')).toBe(`"'=HYPERLINK(""https://example.com"",""x"")"`);
  });

  it("leaves ordinary cells alone, doubles quotes, and writes nothing for null", () => {
    expect(csvCell("plain")).toBe(`"plain"`);
    expect(csvCell('say "hi"')).toBe(`"say ""hi"""`);
    expect(csvCell("a,b\nc")).toBe(`"a,b\nc"`);
    expect(csvCell("a=b")).toBe(`"a=b"`);
    expect(csvCell(null)).toBe(`""`);
    expect(csvCell(undefined)).toBe(`""`);
  });

  it("writes the file the landing page writes: BOM, the nine columns, CRLF, labels", () => {
    const csv = waitlistCsv([signup("ada@example.com", { note: "=cmd|' /C calc'!A0", invited_at: "2026-11-25T01:00:00.000Z" })]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe("");
    expect(lines[0]).toBe(CSV_HEAD.map((h) => `"${h}"`).join(","));
    expect(CSV_HEAD).toHaveLength(9);
    expect(lines[1]).toBe(
      `"2026-11-24T09:12:00.000Z","ada@example.com","英文","Readwise、其他：Pinboard","Hacker News、RSS","Claude","接自己的助手","'=cmd|' /C calc'!A0","2026-11-25T01:00:00.000Z"`,
    );
  });

  it("guards an email that starts with a formula character too", () => {
    expect(waitlistCsv([signup("=x@example.com")])).toContain(`"'=x@example.com"`);
  });
});

describe("labels", () => {
  it("are the landing page's own labels", () => {
    const site = path.join(ROOT, "../site/worker.js");
    if (!fs.existsSync(site)) return;
    const source = fs.readFileSync(site, "utf8");
    const block = source.slice(source.indexOf("const LABELS = {") + "const LABELS = ".length);
    const theirs = new Function(`return (${block.slice(0, block.indexOf("\n};") + 2)});`)();
    expect(LABELS).toEqual(theirs);
    const head = source.match(/const head = (\[[^\]]+\]);/)![1];
    expect(CSV_HEAD).toEqual(new Function(`return ${head};`)());
  });

  it("fall back to the code, and carry what was typed for other", () => {
    expect(label("assistant", "something-new")).toBe("something-new");
    expect(labels("storage", "tabs,other", "备忘录")).toBe("浏览器标签页、其他：备忘录");
    expect(labels("storage", "tabs,other", "", "en")).toBe("Browser tabs, Other");
    expect(labels("sources", "", "")).toBe("");
  });
});

describe("pasted emails", () => {
  it("takes one per line or comma separated, trims and lower-cases", () => {
    expect(parseEmails(" Ada@Example.com \nbo@example.com, chen@example.com;dana@example.com")).toEqual({
      valid: ["ada@example.com", "bo@example.com", "chen@example.com", "dana@example.com"],
      invalid: [],
    });
  });

  it("accepts Chinese punctuation, tabs and blank lines", () => {
    expect(parseEmails("a@example.com，b@example.com；c@example.com、d@example.com\n\n\te@example.com\r\n").valid).toEqual([
      "a@example.com", "b@example.com", "c@example.com", "d@example.com", "e@example.com",
    ]);
  });

  it("keeps each email once and reports what is not an email", () => {
    expect(parseEmails("a@example.com\nA@example.com\nnot-an-email\nb@\n@c.com\nd@example\n<e@example.com>")).toEqual({
      valid: ["a@example.com", "e@example.com"],
      invalid: ["not-an-email", "b@", "@c.com", "d@example"],
    });
  });

  it("returns nothing for nothing", () => {
    expect(parseEmails("")).toEqual({ valid: [], invalid: [] });
    expect(parseEmails(" \n , ")).toEqual({ valid: [], invalid: [] });
  });

  it("uses the landing page's test for an email", () => {
    expect(isEmail("a@b.co")).toBe(true);
    expect(isEmail("a b@c.co")).toBe(false);
    expect(isEmail(`${"a".repeat(250)}@b.co`)).toBe(false);
  });
});

describe("status of a sign-up", () => {
  const rows = joinStatus(
    [signup("new@example.com"), signup("Invited@Example.com", { invited_at: "2026-11-24T09:59:00.000Z" }), signup("joined@example.com"), signup("stale@example.com", { invited_at: "2026-11-20T00:00:00.000Z" })],
    [invitation("invited@example.com"), invitation("joined@example.com", true), invitation("someone.else@example.com")],
  );

  it("is new, invited or joined by the core's invitation list, matched by email", () => {
    expect(rows.map((r) => r.status)).toEqual(["new", "invited", "joined", "new"]);
  });

  it("does not trust invited_at alone: a withdrawn invitation is new again", () => {
    expect(rows[3].status).toBe("new");
  });

  it("carries the account and the times", () => {
    expect(rows[2]).toMatchObject({ user_id: "usr_1", joined_at: "2026-11-24T11:00:00.000Z", invited_at: "2026-11-24T10:00:00.000Z" });
    expect(rows[1].invited_at).toBe("2026-11-24T09:59:00.000Z");
    expect(rows[0]).toMatchObject({ user_id: null, joined_at: null, invited_at: null });
  });

  it("counts sign-ups, invited (joined included) and joined", () => {
    expect(waitlistCounts(rows)).toEqual({ signups: 4, invited: 2, joined: 1 });
    expect(waitlistCounts([])).toEqual({ signups: 0, invited: 0, joined: 0 });
  });
});

describe("storage size", () => {
  it("is written the way a person reads it", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(900)).toBe("900 B");
    expect(bytes(1536)).toBe("1.5 KB");
    expect(bytes(734_003_200)).toBe("700 MB");
    expect(bytes(5 * 1024 ** 3)).toBe("5 GB");
  });
});

describe("the language of the invitation mail", () => {
  it("is the page the person signed up from, in the core's names: zh-Hans is zh, en is en", () => {
    const rows = [signup("ada@example.com", { lang: "en" }), signup("bo@example.com", { lang: "zh-Hans" }), signup("cy@example.com", { lang: "zh" }), signup("dee@example.com", { lang: "en-GB" })];
    expect(mailLanguages(rows, ["ada@example.com", "bo@example.com", "cy@example.com", "dee@example.com"])).toEqual({
      "ada@example.com": "en",
      "bo@example.com": "zh",
      "cy@example.com": "zh",
      "dee@example.com": "en",
    });
  });

  it("matches emails the way the list does (trimmed, lower-cased), and only the ones asked for", () => {
    const rows = [signup(" Ada@Example.com ", { lang: "en" }), signup("bo@example.com", { lang: "zh-Hans" })];
    expect(mailLanguages(rows, ["ADA@example.com"])).toEqual({ "ada@example.com": "en" });
  });

  it("leaves out a language that is neither, and an email with no sign-up row, so the core uses its default", () => {
    const rows = [signup("ada@example.com", { lang: "fr" }), signup("bo@example.com", { lang: "" })];
    expect(mailLanguages(rows, ["ada@example.com", "bo@example.com", "nobody@example.com"])).toEqual({});
  });

  it("takes the newest of several rows for one email (the list comes newest first)", () => {
    const rows = [signup("ada@example.com", { id: 2, lang: "zh-Hans" }), signup("ada@example.com", { id: 1, lang: "en" })];
    expect(mailLanguages(rows, ["ada@example.com"])).toEqual({ "ada@example.com": "zh" });
  });
});

// admin#9: the invitation list draws its notice column only when some row carries a notice state. The core as it is
// today gives none, and a column of 「—」 would say there is a mail that nothing sends. Made-up addresses only.
describe("the notice column of the invitation list", () => {
  const at = "2026-11-24T10:01:00.000Z";
  const withMail = (email: string, mail: unknown, joined = false): Invite => ({ ...invitation(email, joined), mail: mail as InviteMail | null });
  /** Every way a row can be without a state: the field absent, null, and a mail that names none. */
  const stateless = (): Invite[] => [
    invitation("absent@example.com"),
    invitation("absent.joined@example.com", true),
    withMail("null@example.com", null),
    withMail("undefined@example.com", undefined),
    withMail("no.state@example.com", { at, reason: null }),
    withMail("null.state@example.com", { state: null, at, reason: null }),
    withMail("empty.state@example.com", { state: "", at, reason: null }),
  ];
  const STATES: InviteMail[] = [
    { state: "queued", at, reason: null },
    { state: "sending", at, reason: null },
    { state: "accepted", at, reason: null },
    { state: "not_sent", at, reason: "no_mail_service" },
    { state: "failed", at, reason: "refused" },
    { state: "failed", at, reason: "error" },
    { state: "failed", at, reason: "unconfirmed" },
    { state: "failed", at: null, reason: null },
    // A state this portal has no words for is still a state: the cell says 「状态：…」.
    { state: "teleported", at, reason: null },
  ];

  it("is not drawn when no row carries a state: the field absent (the core as it is today), null, or a mail that names no state", () => {
    const rows = stateless();
    expect(showsMailColumn(rows)).toBe(false);
    // Each of them alone, too: none of these shapes brings the column back.
    for (const row of rows) expect([row.email, showsMailColumn([row])]).toEqual([row.email, false]);
    // The list as the core gives it today: email, invited, joined, account id, and nothing else.
    expect(showsMailColumn([invitation("ada@example.com"), invitation("bo@example.com", true)])).toBe(false);
  });

  it("is not drawn for an empty list", () => {
    expect(showsMailColumn([])).toBe(false);
  });

  it("is drawn as soon as one row carries a state, whichever state it is, and wherever the row is in the list", () => {
    for (const mail of STATES) {
      const one = withMail("one@example.com", mail);
      const label = `${mail.state} ${mail.reason}`;
      expect([label, showsMailColumn([one])]).toEqual([label, true]);
      // One row among many without a state: first, last or in the middle.
      expect([label, showsMailColumn([one, ...stateless()])]).toEqual([label, true]);
      expect([label, showsMailColumn([...stateless(), one])]).toEqual([label, true]);
      expect([label, showsMailColumn([...stateless(), one, ...stateless()])]).toEqual([label, true]);
    }
    expect(showsMailColumn(STATES.map((mail, n) => withMail(`all${n}@example.com`, mail)))).toBe(true);
  });

  it("a row carries a state only when its mail names one", () => {
    expect(stateless().filter(carriesMailState).map((i) => i.email)).toEqual([]);
    expect(STATES.map((mail) => carriesMailState({ mail }))).toEqual(STATES.map(() => true));
  });

  it("only the column is hidden: its name and every state word are still in both dictionaries, unchanged", () => {
    const words = (d: Record<string, string>) => Object.fromEntries(Object.entries(d).filter(([key]) => key === "invites.mail" || key.startsWith("invites.mail.")));
    expect(words(zh)).toEqual({
      "invites.mail": "邀请通知",
      "invites.mail.queued": "排队中",
      "invites.mail.sending": "发送中",
      "invites.mail.accepted": "已受理（不等于送达）",
      "invites.mail.not_sent": "没发：没配发信服务",
      "invites.mail.failed.refused": "失败：发信服务拒绝了",
      "invites.mail.failed.error": "失败：没有发出",
      "invites.mail.failed.unconfirmed": "结果未知：可能已经发出",
      "invites.mail.other": "状态：{state}",
      "invites.mail.none": "—",
      "invites.mail.fix_again": "修好配置后，可以撤回再邀请。",
      "invites.mail.second": "再邀请可能让对方收到第二封。",
    });
    expect(words(en)).toEqual({
      "invites.mail": "Invitation mail",
      "invites.mail.queued": "Queued",
      "invites.mail.sending": "Sending",
      "invites.mail.accepted": "Accepted (not the same as delivered)",
      "invites.mail.not_sent": "Not sent: no mail service",
      "invites.mail.failed.refused": "Failed: the mail service refused it",
      "invites.mail.failed.error": "Failed: it was not sent",
      "invites.mail.failed.unconfirmed": "Result unknown: it may have gone out",
      "invites.mail.other": "State: {state}",
      "invites.mail.none": "—",
      "invites.mail.fix_again": "Fix the setting, then you can withdraw and invite again.",
      "invites.mail.second": "Inviting again may send the person a second mail.",
    });
  });
});

// The sentence after inviting from the sign-up list follows what the core answered, not how many were submitted.
// Synthetic data only: example.com addresses, an in-memory stand-in for the core, nothing is sent anywhere.
describe("the sentence after inviting from the sign-up list", () => {
  afterEach(() => vi.unstubAllGlobals());
  const say = (lang: "zh-CN" | "en-GB", emails: string[], answer: InviteAnswer) => {
    vi.stubGlobal("navigator", { language: lang });
    const note = inviteNote(emails, answer);
    return { ...note, text: t(note.key, note.vars) };
  };
  /** As the core's POST /admin/invites: a new address is added, one on the list already is left alone. */
  const fakeCore = () => {
    const list = new Set<string>();
    return (emails: string[]): InviteAnswer => {
      const out: InviteAnswer = { added: [], already: [], invalid: [] };
      for (const raw of emails) {
        const email = raw.trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) out.invalid.push(raw);
        else if (list.has(email)) out.already.push(email);
        else {
          list.add(email);
          out.added.push(email);
        }
      }
      return out;
    };
  };
  // admin#7: the core sends no invitation mail, so no sentence says one is requested; a new invitation says to tell the person.
  const TELL = "tell them yourself";
  const TELL_ZH = "要自己把邀请告诉对方";
  const ASKED = /is requested|was requested|asks for|requests one|请求/;

  it("one person, two operators: the first invite says no invitation mail is sent and to tell the person, the second says it was already on the list and nothing was changed", () => {
    const core = fakeCore();
    const email = "new.ada@example.com";
    const first = core([email]);
    const second = core([email]);
    expect([first.added, first.already]).toEqual([[email], []]);
    expect([second.added, second.already]).toEqual([[], [email]]);

    const zh1 = say("zh-CN", [email], first);
    expect(zh1.key).toBe("waitlist.done_one");
    expect(zh1.text).toBe("已邀请 new.ada@example.com，这个邮箱可以登录了。不会给对方发邀请通知，要自己把邀请告诉对方。");
    expect(zh1.text).not.toMatch(ASKED);
    expect(zh1.bad).toBe(false);
    const zh2 = say("zh-CN", [email], second);
    expect(zh2.key).toBe("waitlist.done_one_already");
    expect(zh2.text).toBe("new.ada@example.com 本来就在邀请名单里，这次没有改动。");
    expect(zh2.text).not.toMatch(ASKED);
    expect(zh2.text).not.toContain(TELL_ZH);
    expect(zh2.text).not.toContain("已邀请");
    expect(zh2.bad).toBe(false);

    const en1 = say("en-GB", [email], first);
    expect(en1.key).toBe("waitlist.done_one");
    expect(en1.text).toBe("Invited new.ada@example.com. This email can sign in now. No invitation mail is sent: tell them yourself that they are invited.");
    expect(en1.text).not.toMatch(ASKED);
    const en2 = say("en-GB", [email], second);
    expect(en2.key).toBe("waitlist.done_one_already");
    expect(en2.text).toBe("new.ada@example.com was already on the invitation list. Nothing was changed.");
    expect(en2.text).not.toMatch(ASKED);
    expect(en2.text).not.toContain(TELL);
    expect(en2.text).not.toContain("Invited ");
  });

  it("matches the address the way the list does: trimmed, lower-cased", () => {
    expect(inviteNote(["New.Ada@Example.com"], { added: [], already: ["new.ada@example.com"], invalid: [] }).key).toBe("waitlist.done_one_already");
    expect(inviteNote([" new.ada@example.com "], { added: ["new.ada@example.com"], already: [], invalid: [] }).key).toBe("waitlist.done_one");
  });

  it("one person the core did not take (invalid), or its answer does not mention: the existing 'invalid' sentence, as a failure, never 'invited'", () => {
    for (const answer of [{ added: [], already: [], invalid: ["bad.address"] }, { added: [], already: [], invalid: [] }]) {
      const zh = say("zh-CN", ["bad.address"], answer);
      expect(zh.key).toBe("invites.add_invalid");
      expect(zh.text).toBe("无效的：bad.address");
      expect(zh.bad).toBe(true);
      const en = say("en-GB", ["bad.address"], answer);
      expect(en.text).toBe("Invalid: bad.address");
      expect(en.bad).toBe(true);
      expect(en.text).not.toMatch(ASKED);
      expect(en.text).not.toContain(TELL);
    }
  });

  it("an answer about other people does not decide it: only this address counts", () => {
    const answer = { added: ["new.bo@example.com"], already: ["new.chen@example.com"], invalid: [] };
    expect(inviteNote(["new.ada@example.com"], answer).key).toBe("invites.add_invalid");
  });

  it("several people keep the counts sentence, whatever the answer", () => {
    const core = fakeCore();
    const emails = ["new.ada@example.com", "new.bo@example.com"];
    core(["new.bo@example.com"]);
    const answer = core(emails);
    expect([answer.added.length, answer.already.length]).toEqual([1, 1]);
    const zh = say("zh-CN", emails, answer);
    expect(zh.key).toBe("waitlist.done_many");
    expect(zh.text).toBe("已邀请 1 人，另有 1 人本来就在邀请名单里。不会给新邀请的人发邀请通知，要自己把邀请告诉他们。");
    expect(say("en-GB", emails, answer).text).toBe("New invitations: 1. Already on the invitation list: 1. No invitation mail is sent: tell each new person yourself that they are invited.");
    // All of them already on the list: still the many-sentence (its counts say 0 and 2); that branch is not changed here.
    const all = core(emails);
    expect(inviteNote(emails, all).key).toBe("waitlist.done_many");
    expect(say("en-GB", emails, all).text).toBe("New invitations: 0. Already on the invitation list: 2. No invitation mail is sent: tell each new person yourself that they are invited.");
  });

  it("the English counts sentence reads for any count, with no singular or plural to get wrong: 'label: number'", () => {
    for (const [added, already] of [[2, 0], [0, 2], [1, 1], [1, 0], [0, 1], [5, 3]]) {
      const answer = { added: Array.from({ length: added }, (_, i) => `a${i}@example.com`), already: Array.from({ length: already }, (_, i) => `b${i}@example.com`), invalid: [] };
      const text = say("en-GB", ["x@example.com", "y@example.com"], answer).text;
      expect(text).toBe(`New invitations: ${added}. Already on the invitation list: ${already}. No invitation mail is sent: tell each new person yourself that they are invited.`);
      expect(text).not.toMatch(/people|were|more|Invited/);
    }
  });

  it("the Chinese counts sentence keeps its counts, and says what is true now", () => {
    expect(zh["waitlist.done_many"]).toBe("已邀请 {added} 人，另有 {already} 人本来就在邀请名单里。不会给新邀请的人发邀请通知，要自己把邀请告诉他们。");
  });

  it("no sentence of the interface says an invitation mail is requested or will be sent; the note above the list and a new invitation say to tell the person (admin#7)", () => {
    const promise = /请求发|会发一封|会请求|发一封邀请通知|is requested|was requested|asks for one|requests one|will be sent/;
    const hits: string[] = [];
    for (const [lang, words] of [["zh", zh], ["en", en]] as const) {
      for (const [key, text] of Object.entries(words)) if (promise.test(text)) hits.push(`${lang} ${key}`);
    }
    expect(hits).toEqual([]);
    for (const key of ["invites.mail_on", "invites.mail_off"] as const) {
      expect(zh[key].startsWith("发出邀请不会给对方发邀请通知，要自己把邀请告诉对方。")).toBe(true);
      expect(en[key].startsWith("Inviting does not send the person an invitation mail: tell them yourself that they are invited.")).toBe(true);
    }
    expect(zh["invites.add_hint"]).toBe("一行一个，或用逗号隔开。");
    expect(en["invites.add_hint"]).toBe("One per line, or separated by commas.");
    for (const key of ["waitlist.done_one", "waitlist.done_many"] as const) {
      expect(zh[key]).toMatch(/不会给.+发邀请通知，要自己把邀请告诉/);
      expect(en[key]).toMatch(/No invitation mail is sent: tell .+ yourself that they are invited\.$/);
    }
  });

  it("has the new sentence in both languages, with the address in it", () => {
    expect(zh["waitlist.done_one_already"]).toContain("{email}");
    expect(en["waitlist.done_one_already"]).toContain("{email}");
  });
});
