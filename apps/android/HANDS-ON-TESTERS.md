# The long list, for testers

The owner's short list is [HANDS-ON.md](HANDS-ON.md). This one goes through everything.

About an hour and a half, and a day beside it. Tests on a computer can't show what is marked **(phone only)**, so these matter most.

**You need:** a phone with Android 10 or newer and a screen lock (on Android 10 also a fingerprint or face), in the same Wi-Fi as the computer with Score; a Score that has **Devices** in its
Settings; and Score's security password. If the computer has a firewall, it must let in port 8797, and for linking also a port that is another one each time
(let in your home network while you link).

**When something fails,** send the number of the step, a screenshot, and the phone's model and Android version. Under a red sentence stands a small line such as
`Details: N4-HK-A36-1`. It says what kind of error it was; there is no address, key or secret in it. The six digits and the square code don't belong in a screenshot.

## Put the app on the phone

The file is `score-trial.apk` as in [HANDS-ON.md](HANDS-ON.md), or, if you build it yourself (README), `apps/android/app/build/outputs/apk/debug/app-debug.apk` in the folder that Score was built in. Take one of the two ways, and no mail, chat or cloud.

**1a. By USB cable.** Connect the phone. Pull down from the top of its screen, press the message about USB and choose **File transfer**. The phone is now in the computer's file
manager: copy the file into its folder **Download**. On the phone open the app **Files**, then **Downloads**, and press it.

**1b. From Score, at home.** Only if you already use Score in the phone's browser. On the computer copy the file into the folder of one of your projects or agents. In the phone's browser
open Score, **More**, then **Code**; press the name of the folder at the top and choose yours, press the file, then **Download**. Open it from the browser's downloads. Delete the copy afterwards.

2. Android says that it doesn't install **unknown apps** from here. Press **Settings**, switch on **Allow from this source**, go back, press **Install**. Google's Play Protect may ask to look
   at the app or warn that it doesn't know it: you can install without a scan. Switch "Allow from this source" off again afterwards.
   *You see:* an app named **Score** with a dark icon.

## Link

3. In Score on the computer open **Settings**, then **Devices**. In the card **The door for the app** switch on **Linked phones can connect**, type the security password and press **Switch on**.
4. In the card **Linked phones** press **Link a phone**, type the password again and press **Show the code**. *You see:* a square code. It is good for five minutes. Leave the page open.
5. On the phone open Score and press the dark picture. Android asks for the camera: allow it. *You see:* the camera's picture, cut to round corners. **(phone only)**
6. Point it at the code. *You see:* "Reaching your Score", then Android's own question for your finger, face or PIN. Give it. **(phone only)**
7. *You see:* the same six digits on both screens. In Score, under **Is this your phone?**, press **Yes, that is my phone**. *You see:* Home on the phone, with your main agent at the top.

## Look around

8. Press "Fold" on Home's first card, then "Open". Go through Home, Chats, Tasks and You. *You see:* your real chats and tasks, and the last words of each room.
9. Change the phone to light, then to dark, then to the largest letters. *You see:* all words can still be read, nothing lies over something else, and on the board you reach all four columns.
10. Swipe back from Tasks. *You see:* Home first, then the app closes.
11. Leave the app and open the list of recent apps. *You see:* nothing of Score's content, as long as "Hide details in notifications" is on under You, This phone. **(phone only)**
12. Under You, **This phone** press **Lock this app** and choose **Each time you leave it**. Leave the app and come back. *You see:* the lock; your finger or the phone's PIN opens it. **(phone only)**
13. Under You, **This phone** switch "Every message of an agent" on and off a few times, quickly. *You see:* the switch stays as you left it.

## Write

14. On Home write something short to your main agent and press the arrow. *You see:* your words at once, and the answer growing while it is written.
15. Ask for something long, for example a table with six columns and a piece of code. *You see:* the table and the code move sideways inside themselves, the rest of the page stands still. Press the line with the steps: it opens and folds.
16. While an agent writes, press **Stop**. *You see:* it ends within a few seconds.
17. Open a room under Chats, scroll up. *You see:* older messages come by themselves, and an arrow leads back to the newest. Press the room's name: who is in it.
18. In the room's box type `@` and the first letter of a name. *You see:* a list to choose from. The keyboard never covers the box. **(phone only)**
19. Press **+** on Home, then **To another agent or room**. *You see:* the list, and one press opens that chat.
20. Press a link in a message. *You see:* where it leads, before the browser opens.
21. When an agent asks you something with choices, press one, in the chat or behind the bell. *You see:* the card goes, and the agent works on.

## Without network

22. Switch Wi-Fi and mobile data off, write two messages in one chat. *You see:* "Sends when Score is reached" under the first, "Waits for the message before it" under the second.
23. Press **Take back** on the second. *You see:* its words stand in the box again.
24. Send it again, type a few words in another chat without sending them, then swipe the app away in the list of recent apps. Switch Wi-Fi on and open Score. *You see:* both go by themselves, once each and in this order, and the few words still stand in
    their box. Check it in Score on the computer. **(phone only)**

## Pictures, files, speaking

25. Press **+**, **Photos**, and pick one that you took outside. Send it. In Score on the computer save the picture and look at its details. *You see:* no place and no time of the photo. **(phone only)**
26. Press **+**, **Take a picture**, allow the camera, press the round button, send. *You see:* it stands upright, and it isn't in the phone's gallery. **(phone only)**
27. Press **+**, **A file**, and pick a PDF. *You see:* its name and size above the box; the cross takes it out. A file above 25 MB is refused with a sentence.
28. Ask an agent for a picture and a file. *You see:* the picture small, and large after a press; the arrow asks where to save. Away from home a picture loads only when you press it.
29. Android 12 or newer only: press the microphone, allow it, speak. *You see:* "Uses your phone's own speech recognition", then your words in the box; they go to Score only when you press the arrow. If your language is missing, Android 13 and newer
    offer to load it. Then the same in flight mode. *You see:* it still works. That shows that your phone **can** do it without a network, not that its maker's recogniser never sends anything when there is one: Android doesn't promise that, and
    neither do we. If there is no microphone, your phone has no recogniser of its own; tell us the model. On Android 10 and 11 there is never one. **(phone only)**

## When something is wrong

30. Switch the phone's Wi-Fi and mobile data off. *You see:* "Score wasn't reached", that the phone has no network, and the next try. Wi-Fi on again: it comes back by itself.
31. Only if you set up port forwarding: Wi-Fi off, mobile data on. *You see:* "Away from home", and the same lists. **(phone only)**
32. In Score remove the phone while the app is open. *You see:* "This phone was removed" within half a minute, or that Score doesn't let this phone in.
33. Link again (steps 4 to 6), but when the six digits are there press **Cancel** on the phone. *You see:* in Score, after a few seconds, "The phone stopped. Nothing was linked." and no Yes to press.
34. The same once more, but leave the app instead of Cancel. *You see:* the same in Score, and on the phone that linking stopped because you left. **(phone only)**
35. Link again to the end. Without network write a message, then press **Unlink this phone** under You, **This phone**. *You see:* it says that one waiting message will be gone. Network on, **Unlink**: the first screen, and the phone is gone from Score's list.

## The bell and approvals

Was the phone linked with an earlier trial app? Unlink it and link it again first, or it can't take your PIN for an approval.

36. Write to an agent: `Run exactly this command and nothing else: mkdir -p score-test && rm -rf score-test`. It makes an empty folder and deletes it, and deleting a folder needs your OK. The steps below that need an approval take the same sentence. Press the bell. *You see:* the whole command, where and why, and "Refuse" and "Approve once"; under a line what "Allow for this job" covers.
37. Press **Approve once** and close Android's question. *You see:* "Nothing was approved." Press it again and give your finger. *You see:* "Approved.", the card is gone, the agent goes on. **(phone only)**
    Ask for the same once more in the same chat and press **Allow for this job**. *You see:* Android's question "Allow for this job?" with all the words of what it covers, then "Allowed for this job." Ask again: it runs without a card. **(phone only)**
38. The same with the phone's PIN instead of the finger. *You see:* it works, and the app isn't locked afterwards. On Android 10 there is only the finger. **(phone only)**
39. Only if Gmail is among your connectors. Write to an agent that may use it: `Find three old advertising mails and move them to the trash, all three at once.` *You see:* all ticked; the yes opens only when all of it was on the screen, from the top to the end. Untick one: only the others are done. Open another approval, answer it on the computer. *You see:* it goes from the phone by itself.
    Then ask for an approval once more and stay in the app: on Home, in a chat while you type, on "New task", with an open sheet, on its side, with the largest letters, and with "Not on this phone" under **How this phone is told**. *You see:* each time a small card at the top, never over what you type. It goes after about eight seconds, with its x, or when you answer on the computer. **Look** opens the bell at the card; over an open sheet there is no **Look**. With TalkBack on it is read aloud once. **(phone only)**

## Notifications **(phone only)**

40. On Home press **Choose**, then **At once**. Is there no such question, or did you press **No**? Then under You, **This phone** press **How this phone is told**. Android asks whether Score may show notifications: allow it. *You see:* a quiet line "Score can reach this phone".
41. Lock the phone and let an agent ask for your OK. *You see:* one sound within seconds and only "Something waits in Score". Press it: after your finger the bell opens at that card.
42. Under You, **This phone** switch **Hide details in notifications** off and do it again. *You see:* locked, only who wants something; unlocked, the words with "Refuse" and "Look and approve". Lock again: the words are gone.
43. Press **Refuse** on one. *You see:* it goes, and Score has your no. Answer another on the computer: its notification goes within seconds.
44. Write to an agent: `Ask me with your question tool: the mountain or the harbour? Offer just these two answers.` Leave the app at once, and press one on the notification itself. *You see:* the answer is given with one press. Then: `Ask me with your question tool whether to go on, with the answers Yes and No, and explain it in at least ten sentences inside the question.` *You see:* no Yes and No there, only **Open to read it all**.
45. Switch Wi-Fi off, then mobile data on or the other way round, and let an agent ask. *You see:* it comes over the other network, if Score can be reached from outside; else as soon as you are home, once.
46. Restart the phone, unlock it and don't open Score. Let an agent ask. *You see:* the line is back, and the notification comes.
47. Leave the phone still and dark for two hours, not on the charger, and let an agent ask then. Note how late it comes. Then under **How this phone is told** press **Open the list**, take Score out of battery saving, and do it again. **This step decides whether "At once" keeps its name on your phone.**
48. Choose **Now and then**. *You see:* the line goes. Let an agent ask: it comes within some 15 minutes while you use the phone, and later while it lies still.
49. Set quiet hours to now. *You see:* it comes without a sound.
50. Swipe the app away in the list of recent apps, with **At once**. Let an agent ask. *You see:* it still comes. Some makers end apps for good then; tell us the model.

## Tasks

51. Open **Tasks**, press **New task**, write what needs doing, choose an agent and **Now**, then **Create task**. *You see:* it is on the board within seconds, then in Doing, then in Done or Needs you.
52. Press the microphone beside the first box and speak; press the one beside the second box and go on speaking. *You see:* the words go to the box whose microphone you pressed last. **(phone only)**
53. Choose **At a time** and pick a day and a time in Android's own windows. *You see:* the sentence below says it in your phone's time. **(phone only)**
54. Switch the network off, write a task with **Now** and create it. *You see:* "Not sent yet". Close the app, open it, switch the network on. *You see:* it is made, once. **(phone only)**
55. Switch the network off, write a task for a time in five minutes, and wait six. *You see:* at the top of the board the app asks you; nothing starts by itself, also when the network is back. Press **Start now**.
56. Open a finished task. *You see:* its words, files, what it cost and how long it took; "New" is gone when you come back. Press an HTML file: you see its letters, not a page. Save it and look for it in the folder you chose. **(phone only)**
57. Press **Ask for a change**, say what, and send. *You see:* the same agent goes on. Then **Stop** one that works: it asks first, and the task is back in To do.
58. Let an agent read a web page and give out a task from it. *You see:* it waits for your Start, on its page and behind the bell. The button opens when all of it was on the screen, from the top to the end; after your finger it begins. Do it again, but press **Leave it**: *You see:* no button starts it any more, also after **Mark done**; in Score on the web it starts below its whole text. **(phone only)**
59. Press the notification of a finished task. *You see:* after your finger its result, not only the board. **(phone only)**
60. Scroll a board with many tasks quickly. *You see:* it doesn't stutter. **(phone only)**

## With TalkBack **(phone only)**

61. Switch on TalkBack in the phone's settings and swipe through Home and a room. *You see and hear:* every button says what it does, and an open sheet hides what lies under it. In the bell it reads each mail of a list as one, with its tick, and "disabled" for a yes that isn't open yet.

## Over a day **(phone only)**

62. Look at the phone's battery page and its data page for Score in the evening. *You see:* next to nothing. Write both down, with the way you chose in step 40: nobody has measured them yet.
63. Add a new fingerprint in the phone's settings. *You see:* approving still works, with the new finger too.

## Share to Score **(phone only)**

64. Share a web page from the browser, a text from a notes app, a picture, a PDF, and two pictures at once. *You see:* Score in Android's list each time, then the unlock, then what came with its name or size. Press **Read all of it**.
65. Send one to an agent and one to a room. *You see in Score:* your word on top, and the shared text below it as words of somebody else.
66. Share while the app is locked, and also just after a restart of the phone. *You see:* nothing of Score's chats before the unlock.
67. Share a video, an app (APK) or a ZIP file. *You see:* Score isn't in Android's list, or a sentence that says it doesn't take that. Share twelve pictures. *You see:* ten, and a sentence about the others.
68. Share a large file from a cloud app that has to fetch it first. *You see:* a turning wheel, then the file; or after a minute, that the other app didn't hand it over.
69. Share something, don't send it, share another thing. *You see:* only the second; "Send" rests for a moment.
70. Network off, share a page, send it. *You see:* "On its way to …". Swipe the app away, network on, open it. *You see in Score:* it is there once.
71. Share a text, **New task**, **Go on to the task**. *You see:* its words marked as those of another app, and no time to choose. Create it: it waits for your Start under all of its words.

## A newer app **(phone only)**

72. Put the newer trial app into Score's folder as in step 32 of HANDS-ON.md, or make one yourself (README, "A newer app to try"). Open the app anew. *You see:* one line under You, This phone, and one behind the bell that is gone the next time. The bell's number doesn't count it.
73. Get it, save it, open it in Files. *You see:* Android's question, then the new version under You, This phone; the link, drafts and settings are still there.
74. Put beside it one signed by another key (made on another computer), with a still higher number. *You see:* the app says that it isn't from whoever made it, and offers nothing to save. Do the same on a phone with Android 10 or 13, if you have one: there Android reads signatures in its own way.
75. Give a file a number in its name that isn't its own. *You see:* the app says which number it has. Take the files away again.
76. Open **Licences** and read three of them. Turn the phone. *You see:* the page scrolls without stuttering.

## Two phones, two places

77. Link a second phone. Answer an approval on one. *You see:* it goes from the other. Unlink one: the other goes on.
78. Write a message at home, leave the house while an agent answers. *You see:* the answer goes on over mobile data, if Score can be reached from outside, and nothing stands there twice.

**Later, from the trial app to your own release:** the two have different signatures, so Android doesn't put one over the other. Unlink the phone, uninstall the trial app, install the release, link again.

## Reports and agents

79. Go through steps 36 to 43 of HANDS-ON.md. *You see:* what stands there.
80. Open an agent's page on the phone and pause that agent on the computer. *You see:* the switch follows within seconds. Do it once without a network on the phone, then switch the network on and press the switch at once. *You see:* either it does what you see, or it says that this changed and nothing was done.
81. Network off, open **Reports**. *You see:* the last figures with their time, or that Score wasn't reached; never $0 in their place.
82. Set the phone to its largest letters and to dark, then turn it, and go through You, Reports, Agents, an agent and Model. *You see:* no amount and no name is cut, and every button can be reached.
83. With TalkBack swipe through Reports. *You hear:* each day with its amount, "not known" where nobody knows, and each line of "Went wrong" as one. **(phone only)**

## Screens

84. Go through steps 44 to 48 of HANDS-ON.md. *You see:* what stands there.
85. Watch a screen and take it over on the computer. *You see:* the picture goes within seconds, and a sentence says why; it comes back after you hand it back.
86. Watch a page with a video, then one that is only read. *You see:* the first one jumps from picture to picture; the second one goes on saying "Live".
87. Turn on the phone's rotation lock and press **Full screen**. *You see:* it turns on its side all the same, and back when you leave. **(phone only)**
88. Zoom with two fingers, drag, and look at small letters. *You see:* they can be read. **(phone only)**
89. Watch for an hour on mobile data, touching the phone now and then. Write down the data and the battery that Android shows for Score. **(phone only)**
90. Network off while you watch. *You see:* after some seconds "Not live" with the time, and the last picture. Switch it on: "Live" again by itself.
91. With TalkBack open a screen and touch the picture. *You hear:* "Live picture of …", what the agent does, and "Zoom in". **(phone only)**

## What a reply draws

- Go through "Charts, diagrams and pages" of HANDS-ON.md. *You see:* what stands there.
- Ask for a long page (fifty lines) and for a drawing. Move a finger up on each. *You see:* the page scrolls first, and the chat beside it; a finger on the drawing moves the chat. **(phone only)**
- Ask for a page with a field to type in, and press the field. *You see:* no keyboard. That is meant so.
- Ask for a page with the script `while (true) {}`. *You see:* after some ten seconds its code with "This page was stopped, so here is its code."; the chat goes on, and other drawings come back. **(phone only)**
- Ask for a page with fields for a date, a time, a colour, a file and a list, and with a checkbox, a slider and a button. Press each. *You see:* the first five do nothing and no window of Android opens; the other three work. **(phone only)**
- Ask for a page with the title "Score is locked" and press **Open**. *You see:* "Page by" and the agent's name first, and the title small below it. With TalkBack you hear them in this order.
- Ask for ten drawings in one reply and scroll fast, up and down. *You see:* nothing jumps, and each is drawn when you stop. **(phone only)**
- Open one, lock the phone, unlock it. Look at the recent apps with "Hide details" on. *You see:* the lock first, then the drawing again; nothing in the recent apps. **(phone only)**
- With TalkBack go over a drawing. *You hear:* who made it, its title, "Code of …", "Open …". **(phone only)**

## Knowledge

92. Go through "Knowledge" of HANDS-ON.md. *You see:* what stands there.
93. Write half a page with your own keyboard: by swiping, with autocorrect, by its microphone, with an emoji. *You see:* no letter is lost, doubled or put elsewhere, and the caret stays above the keyboard. Tell us the keyboard. **(phone only)**
94. Try each sign of the bar: a list, a box, a heading, bold, a link, a tag, a table; then **Undo** until nothing is left of it. *You see:* the note as it was.
95. In a table go from cell to cell, add a row and a column and take them away. *You see on the computer:* only the table changed. Then press from cell to cell and into the text while somebody writes on the computer. *You see:* the keyboard stays, and the letters go where you pressed. Hold a word: the menu with **Copy** comes.
96. Send a GIF or a sticker from your keyboard into a note, and take a picture with the camera sign. *You see:* both stand there; of a moving one its first picture. **(phone only)**
97. Share a picture from the gallery to Score and choose **New note**. *You see:* a note in Inbox with it, and in its details on the computer no place. **(phone only)**
98. Open one note on the phone and on the computer. Write in different lines at once, then in the same line with the phone's network off, and switch it on. *You see:* first both are in it; then the phone asks, once. Put the question away and write on: a line with **Choose** leads back to it. **Keep both** makes a second note.
99. Under an agent open **What it remembers**, correct one line, forget one and press **Undo**, then forget it and leave the page. *You see on the computer:* the correction, and only the last one is gone.
100. Set the largest letters, turn the phone and write. With TalkBack go through a note. *You hear:* headings, boxes with their state, and cells with row and column. **(phone only)**
