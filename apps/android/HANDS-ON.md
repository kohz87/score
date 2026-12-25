# Try it on your phone

About 20 minutes. Tests on a computer can't show what is marked **(phone only)**, so these matter most.

**You need:** a phone with Android 10 or newer and a fingerprint or face set up, in the same Wi-Fi as the computer with Score; a Score that has **Devices** in its
Settings; and Score's security password. If the computer has a firewall, it must let in port 8797, and for linking also a port that is another one each time
(let in your home network while you link).

**When something fails,** send the number of the step, a screenshot, and the phone's model and Android version. Under a red sentence stands a small line such as
`Details: N4-HK-A36-1`. It says what kind of error it was; there is no address, key or secret in it. The six digits and the square code don't belong in a screenshot.

## Put the app on the phone

The file is `apps/android/app/build/outputs/apk/debug/app-debug.apk`, in the folder that Score was built in. Take one of the two ways, and no mail, chat or cloud.

**1a. By USB cable.** Connect the phone. Pull down from the top of its screen, press the message about USB and choose **File transfer**. The phone is now in the computer's file
manager: copy the file into its folder **Download**. On the phone open the app **Files**, then **Downloads**, and press `app-debug.apk`.

**1b. From Score, at home.** Only if you already use Score in the phone's browser. On the computer copy the file into the folder of one of your projects or agents. In the phone's browser
open Score, **More**, then **Code**; press the name of the folder at the top and choose yours, press the file, then **Download**. Open it from the browser's downloads. Delete the copy afterwards.

2. Android says that it doesn't install **unknown apps** from here. Press **Settings**, switch on **Allow from this source**, go back, press **Install**. Google's Play Protect may ask to look
   at the app or warn that it doesn't know it: you can install without a scan. Switch "Allow from this source" off again afterwards.
   *You see:* an app named **Score** with a dark icon.

## Link

3. In Score on the computer open **Settings**, then **Devices**. In the card **The door for the app** switch on **Linked phones can connect**, type the security password and press **Switch on**.
4. In the card **Linked phones** press **Link a phone**, type the password again and press **Show the code**. *You see:* a square code. It is good for five minutes. Leave the page open.
5. On the phone open Score and press the dark picture. Android asks for the camera: allow it. *You see:* the camera's picture, cut to round corners. **(phone only)**
6. Point it at the code. *You see:* "Reaching your Score", then Android's own question for your finger or face. Give it. **(phone only)**
7. *You see:* the same six digits on both screens. In Score, under **Is this your phone?**, press **Yes, that is my phone**. *You see:* Home on the phone, with your main agent at the top.

## Look around

8. Press "Fold" on Home's first card, then "Open". Go through Home, Chats, Tasks and You. *You see:* your real chats and tasks. Writing, new tasks and answers come in later parts; the bell only shows what waits.
9. Change the phone to light, then to dark, then to the largest letters. *You see:* all words can still be read, nothing lies over something else.
10. Swipe back from Tasks. *You see:* Home first, then the app closes.
11. Leave the app and open the list of recent apps. *You see:* nothing of Score's content, as long as "Hide details" is on under You. **(phone only)**
12. Under You press **Lock this app** and choose **Each time you leave it**. Leave the app and come back. *You see:* the lock; your finger or the phone's PIN opens it. **(phone only)**
13. Under You switch "Every message of an agent" on and off a few times, quickly. *You see:* the switch stays as you left it.

## When something is wrong

14. Switch the phone's Wi-Fi and mobile data off. *You see:* "Score wasn't reached", that the phone has no network, and the next try. Wi-Fi on again: it comes back by itself.
15. Only if you set up port forwarding: Wi-Fi off, mobile data on. *You see:* "Away from home", and the same lists. **(phone only)**
16. In Score remove the phone while the app is open. *You see:* "This phone was removed" within half a minute, or that Score doesn't let this phone in.
17. Link again (steps 4 to 6), but when the six digits are there press **Cancel** on the phone. *You see:* in Score, after a few seconds, "The phone stopped. Nothing was linked." and no Yes to press.
18. The same once more, but leave the app instead of Cancel. *You see:* the same in Score, and on the phone that linking stopped because you left. **(phone only)**
19. Link again to the end, then press **Unlink this phone** under You, and **Unlink**. *You see:* the first screen, and the phone is gone from Score's list.

## Over a day **(phone only)**

20. Look at the phone's battery page for Score in the evening. *You see:* next to nothing. Off the screen this version asks nothing.
21. Add a new fingerprint in the phone's settings. Approvals from the phone (a later part) must then ask you to link again; today nothing changes.

**Later, from the trial app to your own release:** the two have different signatures, so Android doesn't put one over the other. Unlink the phone, uninstall the trial app, install the release, link again.
