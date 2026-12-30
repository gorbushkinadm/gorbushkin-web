# Gorbushkin Chat

Gorbushkin Chat is an unofficial browser client for Gorbushka sellers. It is a modified version of
[Telegram Web A](https://github.com/Ajaxy/telegram-tt) (GPL-3.0-or-later), changed starting from November 2026,
and works on Telegram API. It is not affiliated with Telegram.

On top of the upstream client it adds the `src/gorbushkin/` module that connects the seller's account to the
Gorbushkin bot backend. The backend lives in a separate repository; the two talk over HTTP only, and the
contract is `docs/client-api.md` of the bot repository.

While the page is open in the tab that holds the Telegram connection, the module:

- answers the buyers the bot has notified the seller of, with the text the server hands out for each
  notification (`autoReply.ts`, `resolve.ts`). The answer goes out behind the screen: the chat the seller
  has open stays open, and the client itself marks nothing as read. Telegram counts a dialog as read up
  to a message the account sends there, as with any message the seller writes, so what the buyer wrote
  in that dialog before the answer shows as read after it;
- sends the messages of the group chats the server has approved to the server, where the bot recognizes
  devices in them (`ingest.ts`);
- gathers the dialogs it has answered in into a chat folder of the seller's Telegram (`folder.ts`).

The answers and the folder are off until the seller turns them on. The forwarding is not the seller's to
switch: the server says which accounts forward (`ingest.allowed` of the config), and the client only tells
the seller, on the first screen and in the settings, what may leave the device. `ingest_enabled` of the
settings is not looked at. All three stop when the tab is closed, and a seller who closes it while the
answers go out is asked first ("The question before the tab is closed" below). A reconnect does not
stop them: while Telegram is out of reach the module only holds its work back, and it stops when another tab
takes the connection over, when the account signs out, and when the app is locked with its passcode
(`lifecycle.ts`). A lock empties the state of the app down to the lock screen, so there is no account to
act for until it is unlocked, and the service starts anew then; nothing the module keeps is removed by a
lock. Nothing answers under a lock either, and the bar is behind the lock screen, so a seller who keeps a
passcode is told so in the settings (`ui/PasscodeSection.tsx`): as a warning when the app locks itself
after a while without a touch (`passcode.autolockDuration`), which is how a page left to answer alone goes
silent, and as a note otherwise. The bot's message about a client that is gone names the lock among the
causes (`client_alerts.go` of the server). A browser holds several accounts of Telegram, each in tabs of
its own, and each of them has a service of its own: the lock that lets one tab run it is named after the
account (`gb-service:<id>`).

A request is answered when its notification comes to the tab that answers, and nothing is answered behind
the seller's back (`autoReply.ts`). While the service can answer it tells the server so, the sign of life
(`keepWatch` of `backend.ts`): when it starts, once a minute, when the connection with Telegram or the
settings of the server return, and when the page is shown again, never twice within half a minute. The
server counts the time the clients of a seller answer without a break, the watch, and its answer to the
sign of life says two things (below).

Three moments have a sign of life of their own, sent whatever was sent before (`watchNow`, `checkResume`
in `autoReply.ts`): the end of a pause, the minute the seller's hours open, and the report of a wait
Telegram has named. The server ends the watch for a pause and outside the hours, and what comes before
the next sign of life is "missed": left to the minute that comes round, the requests of the first minute
went to the question window and not to their buyers. The client counts both moments by the clock of the
server and looks a second past them. Whatever put the questions off goes at that moment too (the minute
the client asks for nothing after a refusal). A moment further away than a timer of a browser can wait
for is looked at again on the way to it, a day at a time (`RESUME_MAX_DELAY_MS`, and `ui/useRefreshAt.ts`
for the bar): a browser keeps the delay of a timer in 32 bits, one of more than 24.8 days fires at once,
and a pause of a month had the page look at it and the bar draw itself hundreds of times a second for
as long as the page was open. A sign of life that still comes a moment early is answered
with the same refusal: the client then waits for the end the server names, and when that end is over by
its own reckoning it asks again two seconds later, five times at the most, before it falls back to the
minute. A server that refuses through all five is no moment apart: the client is wrong about its clock,
or goes by hours the seller has changed in another browser since it read them, while the bar says that
the answers work. So the config, which tells the clock, and the settings are read anew, once for such a
run of refusals (`isStateReread`).

The asking at the end the server names also serves a device that waits while another device of the
seller is at `@SpamBot`: the server gives it a pause of 15 seconds at a time, and it asks again as each
of them ends. Such a pause is none: the server keeps the watch through it and tells the seller of
nothing, as while this device itself is at the bot. Only its nearness tells it from the pause after the
refusals of Telegram, so a pause without a cause that ends within 20 seconds is taken for it
(`BOT_WAIT_MS`, `isBotWait`): the bar names no pause and has no "Проверить", and the question about what
was missed and the seller's yes to it stay as they were. A pause after the refusals that ends that soon
is as good as over, and loses nothing by being taken for one.

The sign of life also tells the server what kind of client this is: `mobile`, a page in a phone's browser
(`IS_MOBILE`), and `hidden`, a page that is off the screen at that moment. The server uses them for what
the bot tells the seller. When no client of his gives a sign of life for three minutes while answers are
due, the bot writes to him that nobody answers and how to wake the tab, pins that message, and writes
again when a client is back. A tab on a computer goes on in the background, so only its silence counts. A
phone stops a page it does not show, so a page in a phone says at once that it has left the screen
(`handleVisibilityChange`; that request alone is sent with `keepalive`, so that the browser lets it
finish), and the bot writes after a minute of that unless a client on a computer is working. It says as
promptly that it is back, whatever it sent a moment ago: said late, the minute would run out over a seller
who is looking at the page. What cannot be said at once is owed (`isPageUntold`): a page that changes
while a sign of life is on its way says so right after it, and one that comes back while the connection
with Telegram is down, which a phone drops for a page it does not show, says so as soon as it is up. A
sign of life the server did not get is sent once more ten seconds later (`retryWatch`), and after a
second failure the next one goes with the minute: in a tab the browser slows down two minutes may pass
between two signs of life as it is, and one of them lost would otherwise look like a client that is gone.
The bot also tells the seller of a pause of the answers and of its end, and of the answers being turned
on and off. A request to answer is known by its links: the addresses of its buttons and of the words of
its text (`botMessage.ts`). Those messages of the bot have a button that switches the answers, which
leads to no address, and no link, so the client takes none of them for a request. The answer of the bot
to `/login` does carry a link, the one-time one that lets its holder into the seller's account on the
site: a message with such a link is no request either, and the link is sent nowhere (`getIsAuthLink` in
`authLink.ts`; a link to a message of a chat that is named "auth" is told from it by its host). All of
this is the server's, `notification_api/client_alerts.go` of the bot's repository; the client only sends
the two fields.

What the answer of the server says:

- How many requests wait since the watch began (`live`). Some notifications never reach the tab that
  answers: another tab was taking the connection over, the page was being reloaded, Telegram did not
  deliver the message, or the server stored the notification after it was asked about. So when the count
  is not zero the service asks for them with claims that name no links, until one comes back empty. A
  break shorter than three minutes (`CLIENT_WATCH_GRACE_SECONDS` of the server) is no break, and what
  came within it is answered this way without a word.
- What came while nobody was answering (`missed`): the client was closed, the browser had put the tab to
  sleep, the phone was in a pocket, the answers were off, paused or out of their hours. These requests
  are minutes old, and the seller is asked first (`ui/MissedDialog.tsx`): since when there were no
  answers, how many requests came, how many of them can still be answered (not older than 15 minutes,
  `max_age_seconds`), and a button that names that number. His yes is carried out by claims that name the
  watch (`missed_watch`), ahead of everything else; his no is told to the server (`dismissMissed`), and
  those requests are not offered again. A window closed any other way is a no. The question is asked in
  the tab that answers; it goes away by itself when nothing of the break is fresh any more, and it is
  asked anew when another break has added to it. Both words leave a line in the journal. A pause, a
  switch-off or any other refusal that comes as the answer to a claim ends the watch like one that comes
  to a sign of life, and the question goes with it (`getEndsWatch`, `forgetMissed`): left on the screen,
  it took the seller's yes, wrote it into the journal and answered nobody. What a claim is told when
  there is nothing to give for it (`none`, `not_found`, `missed`) is no refusal and ends nothing.

Nothing is taken ahead: one claim brings one task, and it is written at once. Right before the first
message the client tells the server that it is writing (`startAutoreply`); a task the server no longer
counts as this device's is left alone, with nothing written and nothing reported. A task that was taken
and not started — the page was closed, or put to sleep, with it in hand — returns to the others after two
minutes (`CLIENT_CLAIM_LEASE_SECONDS`), and whoever answers then gets it if it is still fresh. A task
that was started is nobody else's: if the page dies between the first message and the report, that
request stays without a known outcome and without a mark, and nobody writes to that buyer again. A task
that came by a claim without links names no message of the bot. Its notification is looked for among the
messages of the bots (`findNotification` in `answerMark.ts`), and when it is found the buyer is searched
for by it, as for a task a message has claimed. A search that a stop of the service has ended, as when
another tab has taken the service over, finds nothing and says nothing about the buyer: the task is left
alone (`leaveTask`) for whoever answers now. Reported, as it used to be, it closed the request with
`buyer_not_found`.

An answer is not written late (`getIsLate` in `autoReply.ts`). A computer that falls asleep between the
word to the server and the message wakes up minutes later with the answer still in hand, and the request
may be another device's by then, or closed. So the client writes within a minute of that word
(`START_LEASE_MS`): an answer that comes back from the server later than that is reported `failed` with
`skipped: late` and nothing is written. A text longer than a message of Telegram goes as several, and
every part has a time of its own (`PART_LEASE_MS`): the next part is written unless the one before it
began more than two and a half minutes ago, which is the 90 seconds a message is waited for
(`SEND_TIMEOUT_MS` in `telegram.ts`) and a minute over them, so that only a sleep stops a text halfway.
A text stopped there is reported `part N/M: skipped: late`, which tells the server that the parts
before it are with the buyer. The time used to run from the start of the whole answer: a first part
that Telegram held for more than a minute, which it does to an account that writes a lot, left the
buyer with the beginning of the prices and no end.
The server has a limit of its own on the other side: a start that is asked for again more than two
minutes after the first is refused, and the client leaves such a task alone like any it is refused.

The journal tells an answer the client itself did not write, because it would have come late or because
the request had grown too old while it waited (`skipped: late`, `skipped: stale`), in the seller's
words and in the colour of a note: "Не отправлено: заявка устарела, пока ждала своей очереди"
(`LATE_JOURNAL_LABELS`, `getJournalDetail` in `ui/labels.ts`). Nothing went wrong there and nothing went
to the buyer, and the line used to read "Ошибка skipped: stale" in red. A text cut short between its
parts stays a failure: the buyer has its beginning.

Four more things of the same flow:

- Telegram answers `RANDOM_ID_DUPLICATE` to a request it has had already: the app sends a request again
  when the connection breaks before the answer, and this is the answer to the second copy. The message
  is with the buyer, so the answer is reported `sent` (`handleSendUpdate` in `telegram.ts`); reported as
  a failure, it would be written again by whoever took the request next. The copy of that message in
  this client keeps the mark of a failed one, the app's own.
- `USER_DEACTIVATED` is said of the account that asks, the seller's own, and is a failure
  (`sendOutcome.ts`); the buyer whose account is gone is `INPUT_USER_DEACTIVATED`.
- A claim names the first 32 links of a message at the most (`CLAIM_LINK_LIMIT` in `backend.ts`), which
  is as many as the server reads.
- An answer takes the draft of the chat with it: Telegram drops what it keeps of a message the seller has
  begun to write to that buyer and has not sent (`shouldClearDraft` in `telegram.ts`). Up to 13.0.5 of
  upstream the app asked Telegram for that with every message, whoever sent it; since 13.0.9 it does only
  when the one who sends says so, and an answer would have left the draft where it was. The owner had looked
  at this in December 2026 and left it as it was, so the answers say so themselves.
  `telegramRequest.test.ts` holds the request an answer comes to, with the sending code of the app as it is.

The clocks (`elapsed.ts`, `clock.ts`). The device has a clock that anybody can set, and the page has one
that nobody moves but that stands still while the computer sleeps (`performance.now()`). What has to
end after a real time, a wait Telegram has named or the end of a pause, goes by the clock of the server.
What only spaces requests out (the half minute between two signs of life, the minute between two
askings of `@SpamBot`, the day between two renewals of the token) goes by the clock of the device and
takes a clock that was set back for "long enough" (`getElapsed`): the worst of that is one request too
many, where the old way stopped the signs of life for as long as the clock had been moved by. And the
two limits after which an answer is not written, the minute above and the age of a request, go by
whichever of the two clocks says more (`getElapsedSince`): a sleep is seen by the one, a clock that was
set back does not hide it from the other, and a clock that is put right by a second drops no answer.
The marks keep to the same: an answer noted "in the future" counts from now (`marks.ts`), and a history
read "in the future" is read again (`answerMark.ts`).

A server built before the watch says so in its config (no `autoreply.protocol`). With it the client sends
no sign of life and looks for nothing by itself: it answers the messages of the bot it sees, as the first
versions did, and "Проверить сейчас" says that the check comes with an update of the server.

A server newer than the build may refuse with a word the build does not know. Such a word is still a
refusal and is read as one of its own, `other` (`parseReason` in `parsers.ts`): the client asks for
nothing for a minute, as after any refusal that will not be over in a moment, goes on sending its sign
of life, and "Проверить сейчас" says that the page is to be reloaded. The answer used to be taken for
a broken one, whole, and every claim and every sign of life of such a tab counted as a request that
failed from then on. `docs/client-api.md` of the bot says what the server owes the open tabs when it
adds a reason.

An answer Telegram refuses with `PEER_FLOOD` (`spam_limited`) stops nothing by itself: the client waits a
few seconds for the server to hear of it and goes on with the next buyer. The server counts such refusals
in a row, and after as many as it is set to (three) it sends the client to `@SpamBot`, Telegram's own bot
that tells whether an account is limited and until when: a claim or a sign of life comes back with the
reason `spam_check`, which only a client that names `protocol` 3 is ever given. The client then does what
the seller would (`spamBot.ts`): writes `/start` to the bot from the seller's account, behind the screen
like every answer, and reads the reply out of the chat. The chat with the bot stays in the seller's list.
The reply comes in the language of the seller's Telegram, and its words may change with time, so no word
of it is read: the end of a limit is found as a date with a time (`spamBotAnswer.ts`). In the answers
seen so far, in English and in Russian alike, it is written "29 Dec 2025, 15:43 UTC"; those answers are
kept word for word in the tests of that file, next to the two that tell of an account with no limit.
Other shapes are read as well, should the bot go over to one: the month by its name in a dozen
languages or in figures, and in any other language by the nearest such day that is not over; the year
first; a clock of twelve hours; a zone like "UTC+3"; and no zone at all, when the date before the time
leaves no doubt. An answer with no such moment ahead names no end. The client
tells the server what it found, the text of the bot and whether the account has Telegram Premium
(`reportSpamCheck`), and the server decides: a pause until the time the bot named, which is no pause when
that time has come already and one of seconds when it is seconds away; no pause at all when
the bot found no limit, since Telegram refuses some buyers of an account that is free (those who take
messages from their contacts only), and the server then counts anew, leaving the buyers it has just asked
the bot about out of that one count; a pause by its own steps when the bot did not answer; or, for an account with Premium whose bot
named a limit or kept silent, the refused answers
once more. For such an account a `/start` to the bot lifts the limit a few times a day even as the bot
says it is limited (the seller's observation, which Telegram documents nowhere), so the server gives the last refused
answers back, the client takes them before anything new like any request that waits, and only when they
are all refused again does the pause begin. Every `/start` counts, so the client is careful with them:
an answer of the bot is read instead of writing again (the page was reloaded between the message and the
report) only when it is the newest message of the chat, stands right after a `/start` of the seller's,
is not older than two minutes, and is not one the server has been told of, since the next asking has to
be a new `/start` (`findStartAnswer` in `spamBot.ts`). Which answers the server has been told of is kept
in the browser for the account (`gb:spam:<id>`, the last five): kept in the page alone, an answer was
read again as a new word of the bot by a page that was reloaded, or by another tab that took the service
over, within those two minutes. What the bot said is kept for ten minutes for a server that could not be
told. The journal has a line for each asking, "Проверка в @SpamBot", with the end of the limit by the
clock of Moscow and the text of the bot under it, and a line for the answers that go again. None of this
was tried against the live Telegram: the texts of the bot are the seller's samples.

The end of a pause is what the bot named when it was asked, or the server's guess when it could not be,
and Telegram may lift a limit sooner. So the seller can have the bot asked without waiting: while the bar
says "Пауза до … мск после ограничения Telegram" it has a second button, "Проверить" (`checkSpamNow` in
`autoReply.ts`). The client asks the bot as it does for the server and sends the word with `manual`,
which the server takes while it holds the answers back and gives the consequences of a word it sent
for. No limit: the pause is over, the client starts a watch at once and the bar says that the answers
work. A limit: the pause lasts until the time the bot names now, the bar shows it, and a window says that
Telegram has not lifted the limit and until when (`ui/SpamCheckDialog.tsx`, `getSpamCheckLabel` in
`ui/labels.ts`); for an account with Premium the window says instead that the next requests are tried,
since the server lets one answer through to see whether the limit holds (it gives nothing back that was
refused before the pause: the pause ended the watch). Outside the seller's hours the server names the
hours and not the pause; the client then keeps the pause on the bar with the time the bot named, as the
bar told it before the press. A bot that could not be asked changes nothing and is not reported, and the
window says why.
While the bot is asked the button reads "Проверяю…" and takes no press. Every `/start` counts with
Telegram, so the bot is asked once a minute at the most (`MANUAL_CHECK_GAP_MS`), and a press before
that is answered by the window; a word the server could not be told is told at the next press, from the
answer that is in the chat already. Only the tab that sends the answers knows of the pause and has the
button, and only with a server that takes such a word: one whose config names the way of asking 4
(`GB_MANUAL_CHECK_PROTOCOL` in `types.ts`). An older server would answer every press with "no such word
is waited for", each for a message to the bot. A service that stops forgets its pause
(`stopAutoReply`): the next start asks the server, and a pause that another tab or another browser has
had lifted meanwhile is not sat out to its old end. A browser that stays paused while the pause is
lifted in another one learns of it when its own pause runs out, or at a press of its own button. Not
tried against the live Telegram either.

A bar across the top of the window tells how the answers are doing (`ui/GorbushkinStatusBar.tsx`,
`ui/StatusBarContent.tsx`). It is shown with the chats of a signed-in account, in every tab:

- A dot and a line: that the answers go out, with a green dot that pulses, or what holds the
  answers back: the seller's own pause, the hours, a limit of Telegram, a wait Telegram has named, a lost
  connection, a server that gives no answer, an account that is not bound to the bot, or one the client
  is binding by itself (`getStatusBarStatus` in `ui/labels.ts`). The tab that sends the answers says what
  keeps them going, "Автоответы работают, пока открыта эта вкладка", and in the browser of a phone or a
  tablet "Автоответы работают, пока вы видите эту вкладку": such a device stops a page it does not show.
  That line does not say that they work while the client knows that none goes out. A tab that does not send
  them may be closed, so it says only "Автоответы работают"; it
  knows of no pause and of no wait, and says in its second line that another tab answers. Every
  time the module names is a time of Moscow, as
  the hours of the answers are, and says so ("мск"): the end of a pause and of a wait in the bar, the
  window of "Проверить", the question about what was missed, the journal. The hours are counted in the browser
  by the rules of the server (`schedule.ts`): the server tells about them only when a claim comes back
  empty, and the bar stays on the screen all day. They are counted by the clock of the server and not
  of the device (`clock.ts`): the config tells it (`server_time`), the client notes at every read of the
  config how far the device is from it, and keeps that in the browser (`gb:clock`), so that the first
  drawing after a reload goes by it as well. A laptop whose zone was picked by hand, with the time typed
  in to match the wall, is hours off, and by its clock the bar said "вне расписания" while the answers
  went out. A server that tells no clock leaves the one Telegram gives the app, which reaches only the
  tab that holds the connection, and only once it is up. The end of a pause comes from the server too
  and is waited for by the same clock. The offset is the device's and has a key without an account
  (`gb:clock`). The line that blames the hours has its word
  "расписания" as a link to the window of the hours (`link` of the status), and under it the bar says
  what time it is in Moscow, where the hours are read, "Сейчас 23:57 по Москве": in few words, a phone
  has room for some forty letters there. A seller the server hands
  out no answers to (`autoreply.denied` of the config, the server's list of such sellers) reads
  "Автоответы для вашего аккаунта отключены" and has no button: nothing in the client turns
  them on. The server answers `denied` to such a seller's sign of life and claims, and the client then
  asks for nothing for a minute, as it does when the answers are off for everybody.
- A server that answers only for the sellers who pay for the bot (`IS_CLIENT_AUTOREPLY_ACCESS_FREE=0`
  there) denies the answers to a seller whose paid access is not in force, and says why in the config
  (`autoreply.unpaid`, with `denied` beside it for the older builds). The line then reads "Автоответы
  работают только на Pro-тарифе", with "Подключить или продлить: /pay в боте" under it, and there is
  no button either: the payment is made in the bot, and the answers come back with it. The seller's own
  switch stays as it was. The tab of the service reads the config every minute meanwhile
  (`refreshWhileOff` in `serverState.ts`) and nothing else, so the answers go on within a minute of the
  payment, with the question about what came while nobody was answering.
- After a reload the bar says what the server said last until its answer comes. The config and the
  settings are kept in the browser for the account (`gb:config:<id>`, `gb:settings:<id>`), and
  `getServerSnapshot` (`ui/moduleState.ts`) gives them as `keptConfig` and `keptSettings` only while the
  first answer is waited for, five seconds at most (`getIsServerStateAwaited` in `serverState.ts`).
  Without them the line read "Настройки ещё не получены с сервера" for a moment at every reload. Nothing
  acts on what is kept: the switch waits for the settings of the server, a press made meanwhile is kept
  and done when they come, however long that takes (it used to be dropped after those five seconds, and
  a seller who had pressed "Пауза" went on answering), and the windows show only what the server has said. A
  server that was just waited for in vain is not waited for anew when the service starts, or the line
  would go back to the old words after it has said that it has none.
- The bar is as tall whatever it says, three times a usual row, so the app under it does not move when
  the answers are paused, wait for their hours or lose the connection. The line and the dot are large.
  The line is as large as the width of the window lets it be in one row: the bar tells the stylesheet
  how long its line is (`--gb-status-chars`, never less than 30 letters, so that a short line such as
  "Автоответы на паузе" is not made larger than the rest), and the letters are counted from that: three
  times the usual for 30 letters from about
  875 pixels of width, smaller for a longer line or a narrower window, never under the usual size. In a
  window of 600 pixels and less the line has two rows, and the bar is as tall as its three parts need. The
  line of the tab that sends the answers is the exception: it stands in one row in a window of any width
  (`isOneRow` of the status, `.oneRow` of the stylesheet). There it has the width of the bar to itself, the
  button stands under it, at the end of the row of the numbers, and the letters are counted from the width
  of the window alone, 12.8 pixels at 375. Under the line is how
  many answers went out within the last hour and since the start of the seller's day
  (`ui/StatusBarStats.tsx`), in every state of a bound account. In a tab that does not send the answers
  the second line names the one that does (`note` of the status). A change that
  failed is told in place of the line, in red, for eight seconds or until the next press
  (`ERROR_SHOWN_MS` in `ui/StatusBarContent.tsx`): the line is the only place the bar has for the state
  of the answers, and an error that stayed there hid it for hours.
- "Сервер автоответов не отвечает, ответы ждут", in the colour of a problem and with "Пауза" still there,
  when the server has given no answer for twenty seconds (`getIsServerSilent` in `backend.ts`). No answer
  is a request that failed or timed out, or a status from 500 up; a refusal (4xx) is an answer. One lost
  request says little and the next one may be minutes away, so ten seconds after the first failure the
  client asks the server once more, about nothing (`GET /api/client/config`), and then once a minute
  until it answers: an answer ends the silence, before the line has named it or within a minute of the
  server's return. Every tab counts by its own requests, the one that does not send the answers as well.
  The two requests that sign the account in are left out: a server where the sign-in by launch data is
  not set up answers that one with a 503 of its own. An account that is not bound is told so first. A
  tab that has no settings of the server to go by says "Сервер автоответов не отвечает" alone, with no
  button, where it otherwise says "Настройки ещё не получены с сервера".
- "Telegram просит подождать до 21:30 27.11 мск, ответы ждут" while Telegram has told the account to wait
  (`FLOOD_WAIT_N` to an answer, or to a step of the search that is not the question about a username).
  The client holds every answer for that long, shows the line at once (`waitUntil` of `getAutoReplyState`)
  and tells the server with the report, `wait_seconds`. The server keeps the wait as a pause of its own
  kind: every claim and sign of life until its end is answered `paused` with `paused_by: "flood_wait"`,
  the bot tells the seller, and the watch is not ended. So right after the report the client sends a sign
  of life to learn the end the server keeps, names that end in the line, and sends another the moment it
  has come; what came meanwhile is handed out then like any request that waits, or put to the seller as
  missed when the wait was longer than the server's grace. `@SpamBot` knows nothing of such a wait, so
  the line has no "Проверить", and the question about what was missed and the seller's yes to it stay as
  they were (`getEndsWatch`). The server counts the wait from the moment it hears of it, so a report
  that did not get through is kept with the moment the wait ends (`wait_until` of `GbKeptReport`,
  `reports.ts`) and names what is left of the wait when it does get through: never more than Telegram
  has named, whatever the clock of the device shows by then, and nothing of a wait that is over. What is
  kept goes again by itself, 15 seconds later, then 30, 60, 120 and every five minutes, from the tab
  that could not send it, whether or not it still runs the service (`planRetry`): an answer that was on
  its way when another tab took the service over ends in the old tab, after the new one has sent what
  was kept until then. It used to be kept without the wait and to go with the next
  report that got through or the next read of the settings: the server, which holds the answers of every
  device for the wait and has the bot tell the seller, did not hear of it.
  A wait on the question about a username alone holds no other answer: the request that needed the
  username is reported `flood_wait` without `wait_seconds`, and buyers who are found another way are
  written to as before; that wait is counted by the clock of the page (`resolve.ts`). A server built
  before this ignores the field, and the client then waits by itself.
- On a phone or a tablet a red line stands over the bar: "Автоответы на телефоне работают только пока вы
  держите этот сайт открытым на телефоне" (`mobileNotice`; `gb-has-mobile-notice` on the page moves the
  app down by it). A phone stops a page it does not show, and a computer does not, so the line goes by
  the device (`IS_MOBILE` of the app) and not by the width of the window.
- A button: "Пауза" turns the auto-reply off at once, "Включить" turns it on after a consent
  (`ui/useAutoReplySwitch.ts`, `ui/AutoReplyConsent.tsx`). The consent says whom the client will write
  to by what the seller's answers are made of (`getConsentText` in `ui/labels.ts`): the authors of the
  requests he has prices for, or, for a seller of one text, everybody the bot tells him of, a buyer he
  has no price for included; that seller used to agree to the first and get the second. What the
  answers are made of is read as the server makes them (`getAnswerMode` in `ui/answerModeForm.ts`), not
  as the choice is kept: one text is in force only for a seller the server lists, and one taken off the
  list keeps the choice in his settings and is answered for with his prices. "Проверить сейчас" goes by
  the same. It is the
  seller's switch of the server, so
  it holds for every browser of the seller. "Подключить", shown for an account that is not bound, opens
  the settings. The same switch is turned by the button under the bot's messages about the answers
  ("The button under a message" in `docs/client-api.md` of the bot), with no client involved, and the
  client learns of it within a minute: one whose answers are on is told `disabled` by its next request
  and reads the settings at once (`noteReason` in `autoReply.ts`), and one whose answers are off reads
  them every minute for as long as they are (`refreshWhileOff` in `serverState.ts`), which a seller
  the server has taken the answers from is spared. That read is of the settings alone and tells
  nobody while the switch stays off: a full refresh has the folder of the answers ask the server and
  Telegram about itself. The one client that is slower is one on a pause of Telegram: it asks the
  server for nothing, and learns that the answers were switched off at the refresh of every five
  minutes; its answers were not going anyway.
- A second button, "Проверить", while a limit of Telegram holds the answers back (`extraAction` of the
  status; described above). It stands before "Пауза". The line gives it the room and gets smaller
  letters for that (`twoActions`, `--gb-status-room`); on a phone the two buttons stand one over the
  other next to the two rows of the line, each 1.5rem tall, and the bar keeps its height.
- Three links, each to a window of the module: "Расписание", "Журнал" and "Настройки". While a window
  is open the bar stays over it, so another link changes what the window shows without closing it, and
  the link of the open window is marked. Its own link, clicked again, leaves the window as it is.
- A fourth one, "Список пользователей", for an admin of the service (`is_admin` of the config). Its words
  are the longest of the row, so in a window up to 990 pixels wide a sign of two people stands for them,
  and the words are its title and its name for a screen reader. The bar of an admin also goes over to the
  short numbers and to the short name of the site in wider windows than the bar of the rest does, and on a
  narrow phone its links stand closer (`withUsers`): the bar has the same height with five links.
- A link to the main site, with the icon of an external link: it opens in a new tab.

The bar is no part of the app. The module renders it into an element of its own next to the app
(`ui/statusBarRoot.tsx`), and its stylesheet moves the app down: `#Main` starts under the bar, becomes the
box its fixed parts are placed in, and gets a `--vh` that is short of the bar
(`ui/GorbushkinStatusBar.module.scss`). What the app shows over the whole window, the dialogs and menus of
`#portals`, stays over the whole window. The window of the module is the one exception: while it is open
the bar is raised to where the app keeps its dialogs (`raised`), and the window is placed in the room the
bar leaves (`window` in `ui/GorbushkinModal.module.scss`). No file of upstream knows about the bar, and
the main menu is upstream's own.

The bar has a light blue of its own, a dark blue in the dark theme of the app, so that it is told at a
glance from the window of the browser above it and from the app below. Its grey and its blue for the texts
are darker than the app's, which are picked for a white background (the same stylesheet).

The module has one window with four contents (`ui/GorbushkinModal.tsx`), and the link of the bar says
which one is shown:

- "Расписание" edits the hours of the auto-reply (`ui/SchedulePanel.tsx`). A time is picked from two
  lists, hours 00–23 and minutes 00–59 (`ui/TimeRangeInputs.tsx`): the time input of a browser shows the
  hours the way the device is set up, in many of them as twelve hours with AM and PM, and the schedule is
  kept in 24. Every option says itself whether it is the chosen one: the renderer of the app gives a list
  its value before the list has its options. Once the server has kept the hours, the button that saved
  them turns green and reads "Расписание сохранено" until the hours are touched again
  (`ui/ScheduleSection.tsx`): a button that only went grey told the seller nothing. The hours of every
  seller are read by the clock of Moscow (`SCHEDULE_TIMEZONE` in `schedule.ts`, and the same on the
  server), and the window says so and what time it is there by the clock of the server: "Расписание
  считается по московскому времени. Сейчас в Москве 13:57." The seller picks no zone. He once could,
  and only the one of his device: a laptop set to a zone it is not in put his hours ten hours away from
  what he meant. `timezone` of the settings is not read, and a save names the zone of Moscow, also to a
  server that still reads the hours in the zone it is told. A device whose clock is more than two
  minutes away from the server's is told so, "Часы этого устройства спешат на 10 ч. …"
  (`getDeviceClockWarning` in `ui/labels.ts`): the hours open and close by the real time, at other
  moments than such a device shows.
- "Журнал" shows what the module has done (`journal.ts`, `ui/JournalPanel.tsx`), in a window wider than
  those of the hours and the settings wherever the screen is wider than a phone's (`.wide` of
  `GorbushkinModal.module.scss`, up to 60rem against 35rem): its lines are text, and in the narrow window
  most of them wrapped. Above it how many
  answers went out within the last hour and since the start of the seller's day (`stats.ts`). The server
  counts them, `GET /api/client/autoreply/stats`, from what every browser of the seller has reported.
  They are asked for while something shows them, the bar or the journal that is open: at once, after
  each answer of this tab and once a minute. A server that has no such route answers 404,
  and neither place then shows numbers. "Проверить сейчас" sends the sign of life without waiting for
  the next round and tells how many requests it found; they are answered one by one. Nothing found is
  told in the words of what the seller sends: "Новых заявок, на которые у вас есть цены, нет." or, to a
  seller of one text, "Новых заявок нет." (`getCheckResultLabel`). The time of a line
  is the time of Moscow, the clock the hours of the answers are read by, and the title over the column
  says so: "Время, мск". The record itself is kept by the clock of the device, in whose order it is
  sorted, and every line keeps how far that clock was ahead of the real time when it was written (`lead`,
  from `clock.ts`); the journal shows the one less the other (`getJournalMoment`), so a laptop whose clock
  is hours off still shows when a thing happened. A line written before the journal kept the lead is read
  by the lead the device has now.
- "Настройки" turns the folder on and off and tells about the forwarding (`ui/GorbushkinPanel.tsx`). For
  an account that is not bound it has the button that binds it (`ui/BindingSection.tsx`); a bound account
  is shown nothing about the binding. A seller the server lists (`autoreply.one_text_allowed` of the
  config) also picks there what an answer is made of (`ui/AnswerModeSection.tsx`, `ui/answerModeForm.ts`):
  "Рассылать по прайс-листу", the draft with their prices, or "Рассылать один текст всем", one text of
  their own that goes to the author of every message the bot tells them about. The text is asked for
  when the second is picked, is no longer than a message of Telegram (4096) and is kept when the seller
  goes back to the prices. The choice is saved by a button, which turns green and reads "Сохранено": a
  switch that took effect at once would start writing to everybody with whatever text was there.
  Nobody else is shown the choice, and a server that knows none sends no `autoreply_mode`, which the
  client then neither shows nor saves.
- Under the one text the same seller sets how often one buyer gets it: the tick "Рассылать одному
  пользователю не чаще 1 раза в" and the period that ends its sentence, from an hour to a year
  (`getRepeatPeriodOptions` in `ui/labels.ts`; the server keeps hours, `autoreply_text_repeat_hours`, and
  0 for no limit). It is saved by the same button as the text and kept when the seller goes back to the
  prices. The server checks it, not the client: `startAutoreply` names the buyer by the id Telegram gives
  them (`peer_id`), the server keeps the list of those the text has gone to, and when the buyer has had it
  within the period it closes the answer itself and refuses the start with `"reason": "repeat"`. The
  client then writes nothing, reports nothing, puts no mark, and leaves a line in the journal: "Не
  отправлено: этот пользователь уже получал текст", in the colour of a note, for it is no failure. Under
  the button the window tells how long that list is and offers "Очистить список получателей"
  (`ui/OneTextRecipients.tsx`; `GET /api/client/autoreply/recipients`, `POST …/recipients/clear`), which
  asks first: after it everybody gets the text again. A server that keeps no limit sends no
  `autoreply_text_repeat_hours`, and the client then shows neither the tick nor the list.

- "Список пользователей" tells an admin who has signed in to the client (`ui/UsersPanel.tsx`,
  `ui/UserRow.tsx`): the name and the username, whether the user is online and when the client was last
  active, whether the answers are on and what holds them back, when the last one went out and how many went
  out today, and since when the user has been here. Who is an admin is the word of the server: `is_admin`
  only draws the link, and `GET /api/client/users` refuses everybody else by itself. "Онлайн" is a request
  to the server within the last minutes, as many as the server says (`online_seconds`). A client that is
  open makes one every minute, and the server hears nothing of a tab that was closed, of an account that
  was signed out or of a page a phone has put to sleep: all of them read "Офлайн" a few minutes later.
  One who is online may still answer nobody (a phone with the page off the screen, a client without a
  connection to Telegram), and the row says that rather than that the client is not there.
  Those who are online come first, by name, and the rest by how lately they were here (`ui/usersList.ts`).
  The list is read when the window opens, every 30 seconds while the tab is on the screen, and at once when
  it is back there. An answer that comes after the answer to a later reading is dropped. The list is kept
  nowhere in the browser: these are names of people, and a refusal of the server (401, 403) takes them off
  the screen, while any other failure leaves them there under its word.
  A username opens the chat in the client, and the window closes for that. It may be an old one, and
  somebody else's by now, so the chat is opened by the id of the user, once Telegram has said that the
  username leads to it (`findNamedUser` in `resolve.ts`, by the same questions and the same wait after
  `FLOOD_WAIT` as the search for a buyer); until then the username is dimmed. When it leads elsewhere, or
  Telegram refuses to say, the window stays and a notice tells why.
  Up to 900 pixels of width there is no room for the six columns, and each user is a card
  (`ui/UsersPanel.module.scss`).

None of them shows the state of the seller's own service, of the server or of the bot: what holds the
answers back is the line of the bar. The window opens in any tab; the strings of the module are in Russian
and live in the module, not in the language packs of Telegram.

Every tab keeps what the server said last, the config and the settings (`serverState.ts`): read when the
service starts and every five minutes after that in its tab, by the bar and the windows in the others,
and whenever another tab of the account has written something new into the storage, which is how a
change made in one tab reaches the rest. A tab
writes its copy down only when it has learned something: the copies of two tabs do not have to be the
same text, since a tab of an older or a newer build keeps other fields of the same answer. When every
read was written down, two such tabs replaced each other's copy and woke each other with it for as long
as both stayed open, two requests to the server a turn. The clock of the server, which is another one
with every answer, is not counted as news. What a save is answered with is shown at once and written
for the other tabs (`noteSavedSettings`, `ui/saveSettings.ts`): the read that follows a save may fail,
and the page would then show what was there before the save with nothing to say that it went through.

A read that fails while nothing is known of the account is made again 3 seconds later, then 6, 12, 24,
48 and every minute until the server answers (`planRetry` in `serverState.ts`), in the tab of the
service and in a tab that shows the settings. With nothing known the client does nothing at all: it
answers nobody, and the bar has no switch to show. The next read used to come with the five minutes,
and in a tab without the service not at all, so one request lost while the page was opening cost the
seller the answers of those minutes.

A tab that does not run the service hears of every change from the one that does, by the storage, what
the server allows the account among it (`gb:config:<id>`, `addSharedStorageListener`): that is how it
learns that the server has switched the answers off or has taken them from the seller. Where no tab
runs the service (Telegram is out of reach, or the tab of the service is of another browser) nothing
would tell it, so while somebody looks at such a tab it asks the server itself, every five minutes
(`watchServerState`).

A save names the settings it changes (`only` of `PUT /api/client/settings`, `saveClientSettings` in
`backend.ts`): the button of the bar names the switch of the answers, and the folder with it when the
consent asks about the folder; the hours name `schedule` and `timezone` (`SCHEDULE_FIELDS`); the choice
of what an answer is made of names its three fields (`ANSWER_MODE_FIELDS`); the switch of the folder
names itself. The page still sends every setting, as it remembers them from a read that may be minutes
old, and the server takes the named ones and keeps the rest as it has them. Before this a save of the
hours from a tab that had not heard yet that the answers were switched off, by the button under a
message of the bot or in another browser, switched them back on behind the seller's back. A server
built before the list takes the whole body, as it did.

Binding gives the client a token of the backend, which has to know whose account asks (`binding.ts`). There
are two ways to get one:

- By the launch data of a Mini App of the bot. The client asks Telegram for the address the app would open
  at (`fetchGbBotAppLaunchUrl`), opens nothing, takes the string Telegram signed for this account out of the
  address (`launchData.ts`) and hands it to the backend. Nothing appears in the chat with the bot, so the
  client does this by itself for an account that is not bound: once when the service starts for it, which
  is right after the login (`autoBinding.ts`), and once more whenever the settings open. Binding turns
  nothing on: the answers stay off until the seller turns them on, after a consent. It needs the app to exist
  and the build to name it (`VITE_GB_BOT_APP`). Telegram gives the launch data of an app only when asked
  about the bot that has it: the first bot, or a bot of its own the build names (`VITE_GB_BOT_APP_BOT`),
  which the client looks up by its username and never writes to.
- By `/login`: the client writes the command to the bot from the seller's account and uses the link from
  the reply. Only on the seller's click, or when a token the backend used to take is refused (below). It
  is what a build without the app does, and what the button of the settings falls back to when the launch
  data gave no token. Telegram may say that the command went without telling which message it became
  (`RANDOM_ID_DUPLICATE`); the link is then taken from whatever the bot sends next, and the history is
  not searched, since nothing in it tells a link that answers this `/login` from one that is used up.

A token the server refuses (401) is dropped, and a note stays in its place that the account was bound
(`clearJwt` in `storage.ts`: the record of the account without a token). The request that met the
refusal waits for a new token and is sent once more with it (`request` in `backend.ts`,
`awaitRebinding`). Getting one is the work of the tab that runs the service (`autoBinding.ts`), whichever
tab met the refusal: until there is a token nothing is asked of the server at all, and a seller who had
the answers on would learn of it by the answers that never went. So the binding is tried for at once,
after a minute, after five, after ten, and then every ten minutes for as long as the service runs; an
attempt waits for the connection with Telegram and does not count when the connection was lost under
it. Every attempt uses the launch data, behind the screen. `/login` is written for it only in the first
attempt after a refusal this page has met while it ran, and not more than once in ten minutes: a server
that refuses every token it has just given would otherwise have the client write to the bot all day. A
loss that was there when the page opened is tried for without a word to the bot. A binding that has
held for ten minutes was a good one, and the next loss starts from the first attempt again. A build
without the Mini App has that one `/login` and then leaves the binding to the seller, in the settings.

An account the seller has deleted on the site is not bound again by the client. The server answers
every request of its token with a 403 that says so (`"reason": "account_deleted"`), and the client then
drops the token whole (`removeJwt` in `storage.ts`): no note stays that the account was bound, so no
tab starts the attempts above. Every attempt the client makes by itself says that nobody asked for it
(`isUnasked` of `bindToBot`). The sign-in by launch data is refused for such an account the same way,
and a link of a `/login` the client wrote by itself is exchanged with `?unasked=1`, which the server
refuses without bringing the account back; either refusal ends the attempts (`accountDeleted`). The
settings then say "Аккаунт удалён на сайте. Чтобы вернуть его, нажмите «Подключить к боту»."
(`ui/BindingSection.tsx`), and that button, which is the seller's own asking, brings the account back by
`/login`. Before this the token of a deleted account went on answering for as long as it lasted, and
when it was refused at last the page wrote `/login` by itself and the link restored the account, within
the hour and without a word from the seller who had deleted it. The tab that meets the refusal drops
what the server had told it with the token (`serverState.ts` listens to the token of its own tab), so
its bar stops saying that the answers work at once and not with the next read of the settings; the
other tabs hear of the token from the storage.

The token is kept fresh (`session.ts`). The server gives a token of the client for 180 days, which is
how long Telegram keeps a session nobody uses unless the account is set otherwise, so the binding lasts
as the login of this client does. A server that renews tokens says so in its config (`session`), and the
tab of the service then asks for a new one once a day (`POST /api/client/auth/renew`, with every config
it reads when the token is older than a day, and at once for a token an older build kept without the
time it was given at): the binding ends only when the client was not opened for as long as a token
lasts. The new token replaces the one it was asked with and nothing else: a binding made anew meanwhile
is the newer of the two. A renewal that fails changes nothing and is asked for again an hour later at
the soonest; the server refuses it for an account that was deleted. A token that came by the link of
`/login` is the site's and lasts 30 days. The storage keeps it as such (`isOfLink` of the record), and
it is renewed right after the sign-in, however new it is: the renewal answers with a token of the
client's, and a seller who binds this way and closes the page within the day is not left with a month.
A server that names no `session` is not asked.

What the module keeps in the browser is kept for the account (`storage.ts`). One browser holds several
accounts of Telegram, each in tabs of its own, so every key ends with the account: `gb:jwt:<id>`,
`gb:settings:<id>`, `gb:config:<id>`, `gb:reports:<id>`, `gb:folder:<id>`, `gb:answered:<id>`,
`gb:spam:<id>`. A tab of one account neither reads nor drops what another one keeps, and a change in the
storage wakes only the tabs of the account it is of. Two keys are the device's: `gb:device_id` and
`gb:clock`. The builds before this kept one account per browser under keys without an id (`gb:jwt`);
a value of those is copied to the key of its account once (`gb:migrated:<id>` marks that it was), and
left where it was for a tab of an older build that is still open. Such a tab and a tab of this build do
not see each other's token or settings from then on, and the lock of the service has another name in
each (`gb-service` there, `gb-service:<id>` here), so the moment when two tabs both take themselves for
the one that holds the connection is not covered between the two of them. An answer cannot go twice
even so: the server gives it to one claim, whatever the tab. Only a reload of the older tab ends that,
and nothing offers one: the app offers it when `version.txt` changes, and every build of the fork so
far carries the version of upstream (see "Things to know about what is served").

An account that signs out of Telegram here takes all of that with it (`signOut.ts`): its keys, the keys
of the older builds when they are its own, and its lines of the journal. The token would let whoever
opens the browser next read and change the seller's settings on the server, and the rest tells what he
did. The module hears of it as a handler of the app's own `signOut` action, which the menu sends and
which the app sends itself when the session was ended from another device; no file of upstream is
changed for it. The service runs for a moment longer, until the app is done with the account, so what
it wrote on its way out is removed once more when it stops. Nobody is bound again after that: no note
is left that the account was bound. A passcode lock removes nothing. When every account is signed out
at once (the button of the lock screen, for a passcode that is forgotten) the app clears the whole
storage, the module's keys with it, and sends no `signOut`. The journal is in a store of its own that
the app knows nothing of, so the module clears it whole as a handler of that action
(`signOutAllAccounts`, `handleSignOutAll`): it used to stay, with the names of the buyers and what was
written to them, for whoever signed in next. The handler is there on a page that opens locked as well:
upstream ships the lock screen in the bundle of the app itself (`bundles/main.ts`), and this module is
loaded with it. What a build from before the handler has left is removed when the module is next loaded
in that browser, before it writes anything (`forgetOrphanJournal`): a browser that keeps no key of the
module (`getHasStoredValues`) is one it has never been loaded in or one whose storage was cleared, and
either way no account is left that the lines could be of. The id of the device is made at that very
moment, so the browser keeps a key from its first load on. It used to be made with the first request
that names it, which an account that was never bound does not send: in such a browser the journal,
where a binding that failed says why, was emptied with every reload.

An answered notification gets a mark: the reaction ✍ on the message of the bot, put on the seller's
behalf (`answerMark.ts`). A reaction is Telegram's own, so every app of the seller shows which requests were
answered, and this one is among those an account without Premium may put. Three rules shape it:

- Only after the whole answer has gone. The queue asks for the mark when the outcome of the task is `sent`,
  which for a long text is after its last part; an answer that was refused, failed or is not known to have
  gone is not marked. The mark is asked for after the report and is not waited for: it holds neither the
  report nor the next answer, and what becomes of it never changes the outcome of the task.
- Only on the notifications of that very request, and on all of them. The claim does not say which one
  that is: when the server has not stored the notification of a message yet, it hands out another waiting
  request of the same author (`pickClaims` of `notification_api`). So the message the claim came from is
  checked: it has to link to the request of the task (`message_link`, compared by the rules of
  `telegramLinkKey` of the server, which `getLinkKey` repeats and whose test cases its test repeats). The
  bot can notify about one message more than once, so every message of the bots that links to the request
  is marked (`findNotifications`): the one the claim came from, then the rest among the incoming messages
  in the state, and, when the state has none, in the latest 100 Telegram gives, read once for the answers
  that go one after another. A request without a link of its own is known by the link to its author and
  by its text in the notification, and is marked only on the message that claimed it: two requests of
  one author can read the same, and nothing would tell their notifications apart.
- No mark is lost to a passing failure (`marks.ts`). The answered requests are kept in the browser for
  half an hour (`gb:answered:<id>`, the latest 200), written down before Telegram is asked for anything. A
  mark that was not put — the notification is not there yet, Telegram asked to wait, the connection was
  lost, the page was reloaded — is tried again once a minute and at the next start of the service, for
  five minutes. A notification that arrives after the answer, about a request that is in the list, gets
  the mark as it comes and is not claimed. What is given up leaves one line in the journal; a refusal of
  Telegram (an error in capital letters that is no request to wait) is given up at once, since the same
  request would be refused the same.
- Nothing of the seller's is taken off for nothing. A mark that is there is not sent again: the regular
  action of the client would take it off. Telegram takes the whole set of an account's reactions at once,
  so what the seller has put goes with the mark as far as the limit of the account lets it (one reaction,
  three with Premium), the oldest pushed out, as when a reaction is added by hand.

The reaction is spelled the way the list Telegram has sent spells it: a variation selector may follow the
sign. This client draws it once Telegram has taken it. A mark that could not be put leaves a line in the
journal, "Отметка ✍ на уведомлении", with what went wrong: the notification was not found, or the answer
of Telegram. The consent to the auto-reply tells the seller about the mark.

The folder of the answers is a chat folder of Telegram named "🤖Re" (`FOLDER_TITLE`), with the icon of
the check mark emoji (`FOLDER_EMOTICON` in `folder.ts`). Telegram keeps an emoji for the icon, and every
app draws it its own way, out of a short list it has pictures for: this one is a speech bubble with a check
mark in Telegram for macOS (`menu_folder_read` in its source of 2022), a speech bubble with a dot in
Telegram Desktop, a plain speech bubble in the web apps, and nothing where an app shows the names alone.
The icon is given once, to a new folder: the seller may pick another one in any app, and the module leaves
it as it is. The client makes it when the
seller agrees: in the consent to the auto-reply, where the box is checked from the start, or by the switch
of the settings. It goes right after "all chats", with the bot pinned, and every dialog the auto-reply answers
in is added to it. The folder is Telegram's own, so every app of the seller shows it. Telegram saves a folder
whole and limits how many chats one folder names, 100 or 200 with Premium, the pinned ones counted, which
shapes the rest:

- The folder is changed by a request of the module (`editGbChatFolder`), which reads the folder from
  Telegram and changes its lists of chats alone (`folderLists.ts`). Upstream's request builds the folder
  from the chats this session happens to know and silently drops the others, a chat the seller added in
  another app among them. The changes go one at a time, each reading what the one before has saved.
- When the folder is full, its oldest chat that is not pinned makes way for a new one (`folderPlan.ts`),
  whether the client put it there or the seller did. A pinned chat is never taken out: pinning is how the
  seller keeps a chat in the folder. A folder that is all pinned is left as it is.
- The oldest chat is the one that has had no new message for the longest time. A chat is as new as the
  list of chats takes it (`selectChatListDate` in `chatDate.ts`, the count `buildChatSummary` of
  `util/folderManager.ts` makes): by its last message, whoever wrote it, the note that a message was
  pinned included; by a draft of the seller; by the day a group was joined. What moves no chat up the
  list keeps none in the folder: an edit, a reaction, a message unpinned or read. The backend adds what
  the list does not show (`orderChatsByListDate`): when the seller put the chat into the folder, so that
  a chat just put in is not the first to leave, and when the client answered there, for a chat the app
  has not loaded.
- A chat that was moved out comes back when it is not the one to go any more: when it is newer than the
  oldest chat the folder of Telegram still has that is not pinned, which a new message there makes it.
  It takes a free place, or else the place of that oldest chat (`returnIds` of `planFolderChange`). The
  service looks at it on every sync, the first one after the start included, so a message that came
  while the client was closed counts too; a new message in a moved-out chat asks for a sync, put off
  as for the answers (`noteNewMessage` in `folder.ts`). A chat without a new message stays out even
  when the folder has room, and so does a chat the app has no key of. The backend is told where the
  two chats are now and keeps the times it had for them. Not tried on a live account: how often
  Telegram lets a folder be changed when many chats take turns.
- The backend remembers every chat of the folder in the order they got there: the dialogs answered in,
  the ones moved out or never taken in included, and the chats the seller has put in, groups and channels
  too (a group or a channel has a negative id, which the client reads like any other, `isChatId` in
  `parsers.ts`; it used to take the whole answer of the server about the folder for unreadable because
  of one such chat). A chat the seller put in in another app is reported at the next look of the
  service and is the newest from then on. A pinned chat is not reported for that: it never makes way. This client shows the
  folder with all the chats the backend remembers (`folderView.ts`, which upstream's folder manager
  asks). No other app of the seller does.
- The tab that holds the Telegram connection makes and fills the folder. The other tabs learn what to show
  from the browser storage.
- The folder is known by its id, which the backend keeps. Telegram gives a folder no other mark that
  stays with it, and the id is a small number the app that makes the folder picks: once the folder is
  removed, the next one may get the same. As their sources stood in December 2026, Android and Desktop take
  the first free number from 2, the web apps the one after the greatest, iPhone and the apps built on TDLib
  any free one up to 254 by lot. So the client gives the folder a number from 100 up (`folderId.ts`). None
  of them comes to it but those that go by lot, once in some two hundred and fifty new folders, and a
  folder kept under such a number is the folder of the answers whatever became of its name and its chats.
  When it is not among the folders of Telegram, it was removed (below).
- A folder made before that stands under the first free number, which Android and Desktop give out again.
  It stays where it is, and is taken for the folder of the answers only while something else tells that it
  is (`getIsAnswersFolder`). A seller who wants it under a number of the new kind removes the folder in
  Telegram and, once the client has noticed, switches it on again: the list of its dialogs starts anew.
  Its name tells it: the folder is made with it. A folder the seller has renamed is known by its chats: at
  least half of the chats the backend marks as named by the folder when this client looked at it last
  (`in_telegram`) are still in it, and the chats the backend keeps are no fewer in it than the chats
  the backend has not heard of. The bot tells the folder only when the backend marks no chat at all,
  and only pinned, as this client pins it. Any other folder under that id is the seller's own, and the
  folder of the answers is taken for removed (below). It used to be enough that a bot of the module was
  anywhere in the folder, or that the chats the backend keeps, the ones moved out long ago included,
  were the most of it. A seller who removed the folder in another app while the client was closed and
  made one of his own, of his bots or of the buyers he deals with, had that folder taken for the folder
  of the answers: every dialog answered in was put there, and its oldest chats were moved out when it
  was full. A renamed folder with the bot pinned in it, as this client pins it, and no chat the backend
  has not heard of beside it is the folder of the answers as well, however few of the marked chats are
  left: a seller who clears most of his folder in one go, on its own screen here or in another app,
  leaves it so, and by the count alone it was taken for removed, with the switch of the folder turned
  off and its whole list forgotten by the backend. The other side of the rule: a renamed folder of the
  answers that has lost more than half of its marked chats and has the bot unpinned, or a chat of the
  seller's own added, is taken for removed; and a folder of his own that has the bot pinned and nothing
  else the backend has not heard of is taken for the folder of the answers.
- A folder that could not be made is not asked for with every answer (`makeRefusal`, `getIsMakingHeld`).
  When Telegram has no room for one more, which for a seller without Premium is ten folders, the next
  try is an hour later; after any other failure (the bot is not found, Telegram refuses) five minutes
  later, then fifteen, then every thirty. A seller who removes a folder of his own, or who switches the
  folder off and on, is served at once. Telegram used to be asked for the eleventh folder after every
  answer and with every read of the settings, all day.
- A change of the folder that Telegram refuses is told to the seller in the settings and written to the
  journal (`notSaved`); the dialogs stay in the folder as this client shows it and go to Telegram with
  the next change.

How the limit counts the pinned chats is not in the documents of Telegram, which disagree: the page of
`dialogFilter` says a folder has unlimited pinned chats, the page of folders says up to
`dialogs_folder_pinned_limit_*`, and no page names an error for a folder over the limit. The apps of
Telegram agree with each other, as their sources stood in December 2026: TDLib, iOS, Desktop, Android and
Web K count the pinned and the included chats of a folder together against
`dialog_filters_chats_limit_*`, and none has another limit for the pins of a folder
(`dialogs_folder_pinned_limit_*` is the archive's). The module counts the same way. Upstream's own check
counts the included chats alone. What the server itself does with a folder over the limit was not tried.

The seller changes the folder by hand through the regular menus of the app, and upstream's handlers hand
this folder over to the module (`folderEdit.ts`), in whichever tab the seller clicks:

- "Add to folder" of a chat puts any chat into the folder of Telegram. The backend is told at once, and
  the chat is the newest of the folder: it makes way like any other once it is the oldest. In a full
  folder the oldest chat that is not pinned makes way for it; when every chat is pinned, upstream's window
  of the limit is shown. A chat is counted against the limit of a folder whether it is pinned or not.
- Unticked in that window, a chat leaves the folder for good: the folder of Telegram and what the backend
  remembers, a dialog that only this client showed there included. A dialog the auto-reply answers in again
  comes back as a new one. A chat the seller deletes leaves the folder the same way.
- "Pin" works inside the folder as in any other. A dialog the folder of Telegram did not name gets into it
  by being pinned, and a pinned chat is never moved out. The module has no limit of its own for the pins:
  a folder pins as many chats as it holds, as in the apps of Telegram.
- The screen of the folder in the settings saves the folder whole. For this folder the save goes by
  `saveGbChatFolder`, which keeps the chats the session does not know. That screen shows the chats of the
  folder of Telegram alone and takes no chat into a full folder. It saves the chats it read when it was
  opened, so a dialog the auto-reply has put into the folder within the last ten minutes is kept by the
  save unless the save names it.

A tab opens with the folder of the answers (`folderDefault.ts`), when there is one to open: the seller's
switch of the folder is on in the settings the browser has kept, the folder the browser remembers is
among the folders Telegram has sent, by its id and whatever its name, and its tab is one the account may
show (the limit of folders without Premium). A folder that was removed, declined or never made leaves the
tab on all the chats. The module follows the list of the folders for the first twenty seconds, so a
folder that has just been made again, or one a stale copy of the state named wrongly, is put right; the
first folder the seller opens by hand ends that, and nothing moves a tab later.

Telegram tells the other apps of an account about a change of a folder, and not the one that made it, so
the module tells the app itself (`folderShow.ts`). The app takes such news as coming from elsewhere and
brings a tab that has the folder open back to all the chats; the folder of the answers changes with every
answer, so the module puts such a tab back where it was.

Turned off, the switch stops new dialogs from being added and leaves the folder alone: the seller removes it
in Telegram like any other. A folder removed in Telegram while the switch is on turns the switch off, after
a second look half a minute later, and the client makes no other one until the seller turns it on again.
The client notes the switch as off the moment the server has taken that (`noteSettingsChange` in
`serverState.ts`), whatever becomes of the read of the settings that follows: when that read failed,
the next look found the switch on, as it had been, with no folder kept, and made the folder the seller
had just removed.
A server that knows no folders is offered none: the switch and the box are not shown.

The client and the main site of the bot are two sites. On the main site the seller answers by hand; the
bar leads there, and the login screens carry the same link next to the "unofficial client" notice, for
whoever does not want to sign in to Telegram here. The link always opens a new browser tab: the client
answers only while its page stays open, so the main site must not replace it.

A visitor who is not signed in does not land on the login screens. The first page is the client's own
(`ui/GorbushkinLanding.tsx`): what the site is, whose it is, what it does with the account, that it is not
Telegram, and one button that leads to the login. A page that opens straight on a Telegram login on a domain
that is not Telegram's is what a phishing page looks like: two days after the first deployment Google Safe
Browsing marked the address as deceptive, and browsers put a red warning in front of it. The step past the
page is remembered for the browser tab only (`landingGate.ts`), so every new visit starts from it.

## The question before the tab is closed

A seller who closes the tab the answers go from, or the whole browser, while the answers go out is asked by
the browser whether to leave (`closeGuard.ts`). "Go out" is the moment the line of the bar says that they
work while the tab is open, and it is read off that very line (`answering.ts`), so the two cannot part
ways. Answers that are on and held back, by a pause or a wait of Telegram, by the hours, by a lost
connection or by a server that is silent, would go on by themselves in an open tab, and the question was
asked then at first. The owner did not want it there: it is for the moment closing the tab stops the answers.

- The owner of the service can take the question from every seller at once: `CLIENT_CLOSE_WARNING_ENABLED=0`
  in the environment of the server, which its config carries as `autoreply.close_warning`. Only a "no" of the
  server counts: one from before the switch says nothing, and the question stays. The config is read when the
  page loads and every five minutes after, so an open tab follows the switch within that time. What the
  module puts back in a page that has stayed (below) does not depend on it.
- The words of the question are the browser's own. No browser shows those of a page there any more (Chrome
  since 51, Firefox since 44, Safari since 9.1), so what closing the tab comes to is said by the line of the
  bar, and by the page once the seller has stayed: "Автоответы отключатся при закрытии этой вкладки".
- A browser asks nothing about a page that has not been touched since it was loaded, and a phone closes
  pages without asking.
- Nothing is asked in a tab that does not send the answers, while they are off or held back, or when they
  come back by themselves: the page reloads itself, the seller presses F5 or Ctrl/Cmd+R. A reload by the
  button of the browser cannot be told from the closing of the tab: the browser announces both to the page
  with the same event and says of neither what it is (the Navigation API is silent about a reload the
  browser starts, tried in Chrome and in Yandex Browser), and both buttons are outside the page. So it is
  asked about, and the answers come back with the page when the seller goes on with the reload. So is
  another account opened in the same tab, which does stop the answers of this one.
- A link to a phone number or an address of mail leaves the page where it is, and the browser announces it
  to the page like any departure. Nothing is asked about it either. A browser without the Navigation API does
  not tell a page where it is going, and there the question comes with these links and with the page's own
  reload.
- The page stands still while the question is open, and the answers with it: a browser runs nothing of a
  page that waits for the answer to its question. A worker goes on under it (tried in Chrome and in Yandex
  Browser), and the connection with Telegram is in the worker of the app, so what the bot sends meanwhile
  reaches the page when the question is closed: a seller who
  stays answers it then, without being asked while the silence was shorter than the server's grace of
  three minutes, and through the question about what was missed after a longer one. Answers that go on
  under an open question would have to be written in that worker, apart from the page and its state: all
  of `autoReply.ts` a second time, in a file of the app.

A seller who stays keeps the tab as it was. The tab that holds the connection with Telegram holds a lock of
the browser for it (`src/util/establishMultitabRole.ts`), and since 13.0.9 of upstream the app lets the lock
go, and tells its other tabs that this one is gone, when the page goes (`pagehide`) and not when the browser
announces that it may (`beforeunload`). A call that is on is hung up at the same moment and no earlier.

Up to 13.0.5 the app said so at the announcement, and a tab could not take that back: the others went on
without it, and the next one connected to Telegram next to it, for the same account. A click on a phone
number in a chat was enough for that. The module moved that word to the going of the page while the service
ran, and handed it back when the service stopped. That part of the module is gone, and it must not come
back: with the lock, the word at the announcement gives the connection to the next tab while this one stays
and goes on answering. `closeGuardTabs.test.ts` holds, with the app's own file, that a tab that stays keeps
the lock and tells nobody anything, with the service running and after it has stopped, and that a tab that
goes does both.

What is left to the module is the state of a page somebody looks at: the app marks a page the browser is
about to leave as one nobody looks at, in which nothing is marked as read, and does not take that back when
the page stays.

## Setup

```sh
cp .env.example .env
npm i
```

| Variable | Meaning |
| --- | --- |
| `TELEGRAM_API_ID`, `TELEGRAM_API_HASH` | Your own application from [my.telegram.org](https://my.telegram.org) |
| `APP_NAME`, `APP_TITLE` | Name of the app, `Gorbushkin Chat` when unset |
| `BASE_URL` | Public address of the deployment; a build without it fails |
| `VITE_GB_API_URL` | Origin of the backend API |
| `VITE_GB_BOT_USERNAMES` | Bot usernames, comma-separated; `/login` goes to the first one |
| `VITE_GB_SITE_URL` | Address of the main site, where the link of the bar and of the login screens leads; without it there is no such link |
| `VITE_GB_BOT_APP` | Short name of a Mini App; with it the account is bound without a message to the bot |
| `VITE_GB_BOT_APP_BOT` | Username of the bot the Mini App is made at; the first bot when unset |

A development build also takes a login token of a local backend from the address, `?gb_auth=<token>`, and
binds the account with it. Production builds do not contain this code.

`npm run build:production` writes to `dist/gorbushkin/`, which is ignored by Git. The rest of `dist/` is the
upstream build tracked by upstream; it is never edited here, so that upstream updates merge cleanly.

npm 11.11, which comes with Node 25.8, refuses the Git dependencies under the `allow-git=root` policy of
`.npmrc`; npm 11.21 installs them. On Node 25.8 ESLint also runs out of the default 4 GB heap when it checks
the whole repository, the untouched upstream included. `.npmrc` replaces `NODE_OPTIONS`, so the limit is
raised on the command line:

```sh
npm run check:ts --node-options="--max-old-space-size=8192"
```

## Deploying

The client is a static site. It is built on a machine with the Node that `package.json` asks for (24 from
24.15 on, or 26) and npm 11.21 or newer, the finished folder is copied to the server, and nothing runs there.

The `.env` of the build:

| Variable | Value |
| --- | --- |
| `TELEGRAM_API_ID`, `TELEGRAM_API_HASH` | The application registered for this client at [my.telegram.org](https://my.telegram.org) |
| `BASE_URL` | The public address, for example `https://regorbushkinbot.ru/`; it goes into the links of `index.html` |
| `VITE_GB_API_URL` | The origin under which `notification_api` answers, the same one the site of the bot uses |
| `VITE_GB_BOT_USERNAMES` | The bot that sends the notifications and answers `/login` |
| `VITE_GB_SITE_URL` | The address of the main site, for example `https://gorbushkinbot.ru` |
| `VITE_GB_BOT_APP` | The short name given to the Mini App in BotFather (`/newapp`, with the main site as its address). The backend must hold the token of the bot the app is made at, see "Rollout" in `docs/client-api.md` of the bot repository. Empty: the account is bound by `/login` |
| `VITE_GB_BOT_APP_BOT` | The username of the bot the Mini App is made at, when it is not the bot of `VITE_GB_BOT_USERNAMES`. With a wrong bot here Telegram says the bot has no such app, and the account is bound by `/login` only |

The `NODE_ENV=development` line of `.env.example` must not be there: with it Vite makes a development build.
The values are built into the files, so changing one means building again.

```sh
npm run build:production
```

The build is in `dist/gorbushkin/`, and the contents of that folder are what the server gets. The branding
plugin has already taken out of it what upstream ships for itself: `get/`, the download pages of Telegram's
own desktop apps, and a helper script of the emoji set.

An archive of a build that is kept to roll back to goes to `.builds/`, which Git ignores. It does not go to
`.cache/`: the `postinstall` script of upstream removes that folder, with whatever is in it, at the end of
every `npm ci` and `npm i`.

The site is served over HTTPS from an origin of its own, not from a folder of the main site. The Telegram
session of the seller is kept in the browser storage of that origin, and whatever else lives on the origin
can read it. HTTPS is not optional: without it a browser gives the page neither a service worker nor the
cryptography the module uses.

```nginx
server {
    listen 443 ssl http2;
    server_name regorbushkinbot.ru;

    ssl_certificate     /etc/letsencrypt/live/regorbushkinbot.ru/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/regorbushkinbot.ru/privkey.pem;

    root /var/www/gorbushkin-chat;
    index index.html;

    gzip on;
    gzip_types text/css text/javascript application/javascript application/json application/wasm image/svg+xml;

    # Everything without a hash in its name is asked about again every time: `index.html`, which names the
    # files of the current build, and `version.txt`, by which an open tab learns about a new one, above all.
    # A chat is addressed by the hash of the URL, so no path has to fall back to `index.html`.
    location / {
        try_files $uri $uri/ =404;
        add_header Cache-Control "no-cache";
    }

    # A file with a hash in its name never changes: the chunks in `assets/` and the workers next to
    # `index.html`, the service worker (`service.worker-<hash>.js`) among them
    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
    }
    location ~ "^/[A-Za-z]+\.worker-[A-Za-z0-9_-]+\.js(\.map)?$" {
        add_header Cache-Control "public, max-age=31536000, immutable";
    }
    # The one file in `assets/` that has no hash
    location = /assets/decoderWorker.min.wasm {
        add_header Cache-Control "no-cache";
    }

    # Emoji pictures are named by their code points and change only with the emoji set of upstream
    location ~ "^/img-apple-(64|160)/" {
        add_header Cache-Control "public, max-age=2592000";
    }
}

server {
    listen 80;
    server_name regorbushkinbot.ru;
    return 301 https://$host$request_uri;
}
```

Things to know about what is served:

- The service worker has no fixed name. It is `service.worker-<hash>.js` in the root of the build, gets a new
  name with every build that changes it and needs no rule of its own.
- An open tab offers to reload when `version.txt` differs from the version it was built with. That is the
  `version` of `package.json`, kept in `public/version.txt`: a build deployed under the same number reaches
  the open tabs only when they are reloaded.
- A tab that has not reloaded yet asks for the chunks of its own build, so the `assets/` of the previous
  build are better left on the server for a while.
- The content security policy comes with `index.html` and lets the page talk to any HTTPS origin, the
  backend included. A stricter policy added by the server would cut the client off from it.
- Depending on its version, the `mime.types` of nginx may lack some of the types the build needs: `.wasm`
  should be `application/wasm`, `.webmanifest` — `application/manifest+json`, `.avif` — `image/avif`.

  ```sh
  curl -sI https://regorbushkinbot.ru/assets/decoderWorker.min.wasm | grep -i content-type
  curl -sI https://regorbushkinbot.ru/site.webmanifest | grep -i content-type
  ```

On the server of the bot, `CORS_ORIGIN` of `notification_api` has to name the origin of the client next to
the origin of the site, comma-separated, and `notification_api` has to be restarted. The order in which the
server side is rolled out is in `docs/client-api.md` of the bot repository, section "Rollout".

`SOURCE_CODE_URL` in `src/gorbushkin/branding.ts` has to lead to the public repository of this fork. The
client is given out to everybody who opens the site, and GPL-3.0 asks that the source of what is given out
be available to them. Two places point to it: the "unofficial client" notice in the settings of the module,
and `license.txt` in the root of the build (`public/license.txt`), for whoever has not signed in. The login
screens carry no such link. When the address changes, it changes in both; a test compares them.

## Live check on a developer machine

A development build can be tried with a real Telegram account without the production server and without the
real bot.

1. The server is the isolated copy of the stack from the bot repository; `tests/client_api_e2e/run.py` there
   tells how to start it. It listens on `http://127.0.0.1:18081`, and for a live check its
   `notification_api` is started with `CLIENT_INGEST_MODE=all`.
2. The `.env` of the client: the real `TELEGRAM_API_ID` and `TELEGRAM_API_HASH`,
   `VITE_GB_API_URL=http://127.0.0.1:18081`, and in `VITE_GB_BOT_USERNAMES` any bot the account can write to.
   The client writes `/login` to that bot when its token is refused or "Подключить к боту" is pressed and
   the launch data gave no token, so it is better a bot of one's own.
3. `npm run dev`, open `http://localhost:1234` and sign in to Telegram by the QR code. The dev server listens
   on every network interface; `npm run dev -- --host localhost` keeps it to this machine.
4. In the bot repository, `python3 tests/client_api_e2e/live.py login <telegram id>` prints an address with
   `?gb_auth=`. The id is the number after `#` in the address when Saved Messages is open. Open the printed
   address in the very tab the client runs in, not in a new one: a token is taken only by the tab that holds
   the Telegram connection, from its own address. The link works once, for ten minutes, and binds the client
   to the local server.
5. The rest is done from the bot repository, with the same script:

   | Command | What it does |
   | --- | --- |
   | `live.py switch-on <id>` | Turns the auto-reply on, round the clock, as "Включить" of the bar does. The client learns it when the schedule or the settings are opened, when the page is reloaded, or within a minute. It sets `ingest_enabled` too, which the client does not look at: who forwards is `CLIENT_INGEST_MODE` of the server |
   | `live.py notify <id> --to <username> [--to-id <id>] [--wrong-fingerprint]` | Stores a notification about a request of that user. The client answers it by itself within a minute, and at once on "Проверить сейчас" in its journal; the notification is good for 15 minutes. With `--to-id` the fingerprint is the real one; with `--wrong-fingerprint` it is somebody else's, and the client has to refuse to write |
   | `live.py approve <chat id>` | Approves a group for forwarding, by its bare id as in `t.me/c/<id>/<message>` |
   | `live.py status` | Shows what the client reported and what it sent into the queue |

No bot sends a message about a notification stored by `notify`, so the answer of such a check gets no
mark, and the journal says the notification was not found. To see the mark, give `notify` a
`--message-link` and make the bot of the check send the account a message with that link, in a button or
in the text: the client answers when the message comes and puts ✍ on it.

`notify` makes the client send a real message to a real person, the one named by `--to`. That person has to
be a second account of one's own.

## Changes to upstream files

Everything else lives in new files (`src/gorbushkin/`, `src/api/gramjs/methods/gorbushkin.ts`,
`plugins/gorbushkinBranding.ts`, `tests/init.ts`).
`tests/` is ignored by upstream, which keeps its own Vitest setup out of the repository, so `tests/init.ts`
is added with `git add -f`.

| File | Change |
| --- | --- |
| `src/global/actions/all.ts` | Imports the module |
| `src/api/gramjs/methods/index.ts` | Exports the module's own Telegram methods |
| `src/util/folderManager.ts` | A folder is built with the chats the module adds: the dialogs of the folder of the answers that the folder of Telegram does not name |
| `src/components/left/ChatFolderModal.tsx` | The window "add to folder" shows the folder of the answers as ticked for those dialogs too |
| `src/global/actions/api/chats.ts` | `editChatFolders`, `toggleChatPinned` and `editChatFolder` hand the folder of the answers over to the module |
| `src/global/actions/api/messages.ts` | `deleteHistory` lets the module take the deleted chat out of the folder of the answers |
| `src/components/auth/Auth.tsx` | The page that introduces the client, shown before the login screens; the "unofficial client" notice on them, with the link to the main site |
| `src/util/localization/index.ts` | Renames the app in the strings in which it calls itself Telegram |
| `src/components/ui/ConfirmDialog.tsx`, `src/components/main/Dialogs.tsx`, `src/components/main/BotTrustModal.tsx` | Dialogs without a title of their own are titled with the name of the app |
| `src/hooks/useMessageMediaMetadata.ts`, `src/util/passcode/passkey.ts` | The name of the app in the media controls of the system and in a passkey |
| `src/util/websync.ts` | No login state sync with `t.me` |
| `vite.config.ts` | Branding plugin; no `_websync_` script sources in the CSP |
| `public/favicon*`, `public/apple-touch-icon*`, `public/icon-*`, `src/assets/telegram-logo*.svg` | Placeholder icons under the upstream names |
| `.env.example`, `.gitignore` | Own variables, the build folder and the folder of the kept builds |

A commit of upstream may be taken before the next merge, unchanged and with the line
`(cherry picked from commit …)` in its message. The merge then finds the same change on both sides and has
nothing to resolve in it. Taken so far:

| Commit of upstream | Why it could not wait |
| --- | --- |
| `fba430bb7` "Auth: Support login codes of any length" | By December 2026 Telegram sends login codes of six digits as well as of five. The code screen cut what was typed to five and sent it by itself, so nobody with a longer code could sign in by a phone number. `src/gorbushkin/loginCode.test.ts` follows the length from the answer of Telegram to the input field. The merge of 13.0.9 brought the same commit and had nothing to resolve in it |

## Updating from upstream

```sh
git fetch upstream
git merge upstream/master
npm ci
npm run check:ts --node-options="--max-old-space-size=8192"
npm run check:css
npm run test
```

`npm ci` ends with the removal of `.cache/`, so nothing that is worth keeping lives there (see "Deploying").

The module is written to survive such a merge with no change of its own, and nothing can promise that it
always will: it calls functions of the app, and the app is free to change them. What makes an update safe
is that a break is loud:

- A conflict can arise only in the files of the table above, in the few lines the module has there. The
  merge of 13.0.2 to 13.0.5, about a hundred commits with a redesign among them, gave two, both in the
  line that titles a dialog: upstream's new line is taken, with `PAGE_TITLE` in place of
  `lang('Telegram')`. The merge of 13.0.5 to 13.0.9, 85 commits with a news feed among them, gave two more,
  in the two lists the module is added to at the end (`src/global/actions/all.ts`,
  `src/api/gramjs/methods/index.ts`): upstream had added a line of its own at the same end. Both lines stay,
  the module's last.
- A function of the app that the module calls and upstream has renamed, removed or given other arguments
  fails `check:ts`.
- A line of the module that a merge has dropped from a file of upstream without a conflict fails
  `src/gorbushkin/upstream.test.ts`, which names every such line. The same test names what the stylesheet
  of the bar takes for granted about the app: the `#Main` element, `--vh`, `#portals`, what the question
  before the closing of the tab does: the event the app gives a tab up at, and what the answers do: the way
  the app decides about the draft of a chat.
- A function of the app that keeps its name and its arguments and does something else fails neither. Three
  tests run the module with the app's own code in place of a stand-in, with only the wire to Telegram cut,
  and fail when that code begins to behave otherwise: `telegramRequest.test.ts` (an answer, up to the request
  to Telegram and back to its outcome), `botMessageUpdate.test.ts` (a notification of the bot and a message
  of a chat, from what Telegram sends to what the module reads in them) and `closeGuardTabs.test.ts` (which
  tab holds the connection when a seller stays). The merge of 13.0.9 changed two such things, and neither
  was a conflict: the app stopped asking Telegram to drop the draft of a chat with every message, and it
  began to give a tab up for gone when its page goes. The first is answered in `telegram.ts`; the second
  made a part of `closeGuard.ts` unnecessary and, left in, harmful (see "The question before the tab is
  closed"). Before such a merge is taken, the functions the module calls are worth comparing between the
  two versions one by one.
- What the tests cannot see is the look. After an update the bar is worth one glance at a wide window, at
  a window under 926 pixels, where the app pins the chat list to the window, and at a phone.

The client never calls itself Telegram: that is a condition of Telegram for third-party clients, and a site
that does gets marked as phishing. Telegram as the service the client works with is named freely. After an
update from upstream three things watch over this:

- The branding plugin (`plugins/gorbushkinBranding.ts`) fails the build, and for `index.html` the dev server
  as well, when a static page mentions Telegram: `index.html`, the manifests, the page of a failed share, the
  page of an unsupported browser, or a page upstream has added. It also fails when a page it rewrites has
  changed. Its lists of replacements and of allowed mentions are what to update.
- `src/gorbushkin/branding.test.ts` fails when the fallback language file gains a string in which the app
  names itself. Such a string gets its key into `src/gorbushkin/branding.ts`.
- The same test fails when the code titles something with `lang('Telegram')` or a literal `'Telegram'`. Such
  a place takes `PAGE_TITLE` of `src/config.ts`.
