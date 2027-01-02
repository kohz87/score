# Try the app on your phone

Do it in this order; the most important comes first. Steps 1 to 19 take about half an hour. **(phone)** means: only a real phone can show it, no test on a computer has. Look twice there.

**You need:** a phone with Android 10 or newer and a screen lock (Android 10: also a fingerprint), in the same Wi-Fi as the computer with Score, and Score's security password. A firewall on that computer must let in port 8797,
and while you link, one more port that changes each time.

**When a step fails,** send its number, a screenshot, and your phone's model and Android version. No screenshot of the square code or the six digits, please.

## Put it on the phone

The app lies ready on the computer with Score: `score-trial.apk`, in a folder that you were told, version 0.5.0. Nothing has to be built.

1. Bring that file into the phone's **Download**. Plug the phone in by USB, choose **File transfer** on it, and copy the file over in the file manager. If you sit at another computer, fetch it there first, in a terminal: `scp YOU@ADDRESS:FOLDER/score-trial.apk .` (what you use for `ssh` to the computer with Score, and that folder).
2. On the phone open **Files**, then Downloads, and press the file. Android asks whether Files may install apps: allow it, then **Install**, or **Update** if you have an earlier trial app. *You see an app named Score; under You, This phone, it says version 0.5.0.* **(phone)**

Is the phone linked already, from an earlier trial? Then press **Unlink this phone** under You (in a newer app: You, **This phone**) before step 3, so that it is linked anew and approving takes your PIN too.

## Link

3. In Score on the computer: **Settings**, **Devices**, switch on **Linked phones can connect**. Then press **Link a phone** and **Show the code**.
4. On the phone open Score, press the dark picture, allow the camera, and point it at the code. **(phone)**
5. Android asks for your finger, face or PIN: give it. *Both screens show the same six digits.* **(phone)**
6. In Score press **Yes, that is my phone**. *The phone shows Home.*

## Unlock

7. On the phone, under **You**, open **This phone**, press **Lock this app** and choose **Each time you leave it**. Leave the app and come back. *It asks for your finger or PIN.* **(phone)**
8. Open the list of recent apps. *Nothing of Score can be read there.* **(phone)**

## Send

9. On Home write to your main agent and press the arrow. *Your words stand there at once, and the answer grows.*
10. Press **+**, then **Photos**, send a picture and ask what is on it. *The agent says it. If its model takes no pictures, a line says so and what to do.* **(phone)**
11. Switch Wi-Fi and mobile data off, send a message, and swipe the app away. Switch Wi-Fi on and open Score. *It goes by itself, once.* **(phone)**

### Charts, diagrams and pages (new in 0.5.0)

- Ask an agent: `Draw a pie chart of 1,800 for rent, 600 for food and 300 for travel, as an SVG in your reply.` *While it writes, a frame says "Drawing when the reply is done". Then the chart stands in it, and nothing around it moves.* **(phone)**
- Press **Code**, then **Drawing**. *The frame keeps its size.* Press **Open**, make it larger with two fingers, press Back. *You are at the same place in the chat.* **(phone)**
- Ask for a diagram in Mermaid, then for a small HTML page with a button that counts. *Both are drawn; the button counts.* **(phone)**
- Ask for a chart saved as `chart.svg` and named in the reply as a picture. *It is drawn too. This one needs the new Score on the computer; an older one shows only its words.*
- Turn on the phone's dark look and look at them again. **(phone)**

## Approve

12. Write to an agent: `Run exactly this command and nothing else: mkdir -p score-test && rm -rf score-test`. *A small card at the top says who asks for what, and the bell shows a number. Leave it alone: it goes after about eight seconds.* (It makes an empty folder and deletes it.)
13. Press the bell, read the card, press **Approve once**, give your finger. *"Approved.", and the agent goes on.* **(phone)**
14. Do step 12 again, press **Look** on that small card, then **Refuse**. *No finger is asked, and nothing is run.*

### For the rest of the job (new in 0.4.0)

- Do step 12 again and open the card. *Under "Refuse" and "Approve once" stands a line, "For the rest of this job", what that covers, and "Allow for this job".*
- Press **Allow for this job**. *Android asks "Allow for this job?" and repeats what it covers, to its last word.* Give your finger. *"Allowed for this job."* **(phone)**
- Write the same message in the same chat again. *It runs without asking you.*
- With the largest letters in the phone's settings, look at such a card. *All words of the buttons are there.* **(phone)**

## Share

15. In the phone's browser open a page, press **Share** and choose **Score**. *After the unlock you see the page's address and your agents.* **(phone)**
16. Choose an agent, add a word, press **Send**. *"Sent to …", and the agent answers in its chat.* **(phone)**
17. In your photos choose two pictures and share them to Score. *Both stand there with their size.* **(phone)**
18. Share something and close the sheet without **Send**. *Nothing was sent.*
19. Share a text, choose **New task**, then **Go on to the task**, and create it. *It waits; it starts only when you press Start under all of its words and give your finger.* **(phone)**

## Be told

20. Under **You**, **This phone** press **How this phone is told**, choose **At once**, and allow notifications. *A quiet line says that Score can reach this phone.* **(phone)**
21. Lock the phone and do step 12 from the computer. *Within seconds: "Something waits in Score", and no more.* **(phone)**
22. Press it. *After your finger the bell opens at that card.* **(phone)**
23. Leave the phone dark and still for two hours, off the charger, then do step 21 again. Note how late it comes. **(phone)**
24. If it was late: under **How this phone is told** press **Open the list**, take Score out of battery saving, and try once more. **(phone)**
25. Restart the phone, unlock it, don't open Score, and do step 21 again. *It still comes.* **(phone)**

## Tasks

26. Under **Tasks** press **New task**, write what to do, choose an agent and **Now**. *It is on the board, then in Done or Needs you.*
27. Open the finished task. *You see its result.* Save a file of it, and look for it in the phone's Files. **(phone)**

## Look and read

28. Switch the phone to dark, then to its largest letters, and go through Home, Chats, Tasks and You. *All can be read. Only the round + of Tasks lies over the board, and the last card can be scrolled out from under it.* **(phone)**
29. Turn the phone on its side and back while you write. *Your words stay.* **(phone)**
30. If there is a microphone in the box: press it and speak. *Your words stand in the box, and nothing is sent.* **(phone)**
31. Only if Score can be reached from outside: Wi-Fi off, mobile data on. *You see: "Away from home", and the same chats.* **(phone)**

## Knowledge (new in 0.3.0)

- Under **You** open **Knowledge**. *Your folders and notes, sorted by name, with Memory last.*
- Press **Quick note**, write a line, press **Checkbox**, and **Save**. *It lies in Knowledge on the web too.*
- Open a note, press **Write** and type with your own keyboard. *There is no Save button: it saves by itself.* **(phone)**
- Press **Photo**, then **Photos** or **Take a picture**. *The picture stands in the note, here and on the web.* **(phone)**
- Tick a box without pressing **Write**, and change a number in a table.
- Write in the same note on the web and on the phone at once, in different lines. *Both stay.*
- Switch Wi-Fi off, write a line, close the app, switch Wi-Fi on and open it. *The line comes by itself.* **(phone)**
- In a note press **More**: older versions, move, a tag, delete. *After Delete you can press Undo.*
- In **Memory** open an agent. *What it remembers, with Correct and Forget.*

## A newer app

When Score has fetched a newer app from GitHub, or one lies in its folder `android-app` (`apps/android/README.md`), the app says so. From GitHub only the signed app hears of one, not the trial app.

32. *"A newer Score app is ready" stands under You and behind the bell.*
33. Press it, then **Get it from Score**, then **Save it on the phone**, and choose Downloads. *It says "Saved."* **(phone)**
34. Open that file in Files. *Android asks whether to update Score. After that you are still linked, and under You, This phone, it says the new version.* **(phone)**
35. Under **You**, **This phone** press **Licences**, and one of the names. *Its licence stands there.*

## Reports and agents

This needs an app and a Score that both have them: You then shows **Reports** and **Agents**.

36. Under **You** press **Reports**. On the computer open Score's page Reports for the last 7 days. *Both say the same amount. What coding agents would cost stands by itself and isn't in it.*
37. Press **Today**, then **4 weeks**, then a line under "Went wrong" that has an arrow. *Its task or chat opens, and Back leads to Reports again.*
38. Under **You**, **Agents** press an agent and switch **Pause** on. *No finger is asked, and Score on the computer says that it is paused.*
39. Switch it off again. *Now your finger is asked. Close the question first: it stays paused. Then give your finger.* **(phone)**
40. Under **Agents** press **Pause all agents**, then **Pause all**. *Everyone is paused, on the computer too.* Press **Resume all** and give your finger. **(phone)**
41. Press one of Score's own agents, then **Model**, and choose another. *After your finger Score on the computer shows it too.* Put it back in the same way. A coding agent has no such choice. **(phone)**
42. On the computer open **Settings**, **Devices**, **What phones changed**. *Steps 38 to 41 stand there with your phone's name.*
43. Open **Reports**, turn the phone, leave the app until it locks, and come back. *You are still on Reports.* **(phone)**

## Screens

This too needs an app and a Score that both have it, and an agent with a screen of its own.

44. Ask that agent to look something up in its browser. *On Home a card shows its screen, small and live.* Press it.
45. Look on for a while. *The picture follows within a second or two, and the steps below say what it does.* Press the picture, drag it, press it again. **(phone)**
46. Press the sign with the four corners. *The phone turns on its side and the picture fills it.* Press **Back**. **(phone)**
47. Open the list of recent apps, then come back. *Nothing of the screen can be seen there.* **(phone)**
48. Press **Stop**, read what it says, press **Stop it**. *The agent stops, on the computer too, and the last picture stays.*

## Knowledge

This too needs an app and a Score that both have it.

- **a.** Under **You** open **Knowledge**, a folder, then a note. Press the pen and write in the middle of it, with your own keyboard. *A second after your last letter it is on the computer too.* **(phone)**
- **b.** Press the photo sign and pick a picture; then hold a finger on the text and paste one that you copied elsewhere. *Both stand in the note, on the computer too.* **(phone)**
- **c.** Network off, write a line, swipe the app away, network on, open it. *The line is in the note, once.* **(phone)**
- **d.** Press **More**, **Delete**, then **Undo** on the list. *The note is back.*

## The end

49. In the evening look up in the phone's settings how much battery and data Score used. Write both down. **(phone)**
50. Under **You**, **This phone** press **Unlink this phone**. *The first screen comes, and the phone is gone from Score's list.*
51. Link again (steps 3 to 6). *Your chats are back.*
52. In Score remove the phone while the app is open. *Within half a minute the phone says that it was removed.*

**From this trial app to your own release:** the two are signed differently, so Android doesn't put one over the other. Unlink, uninstall the trial app, install the release, and link again.
