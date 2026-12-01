if a site asks to sign in, the runner pauses while user log in
saving an edit creates a new version
use chrome.debugger to dispatch clicks and keystrokes, native "select" controls are handled separately because debugger input is not working
most users will work through the guided editor, but the raw text is available under,
sharing works by looking up an existing account by email and granting it access, no email verification or mail service for simplicity
runner interprets the steps in the file
confirmation check only looked at clicks.
AI is optional, if the user turns it off or the model call fails, the recorder still turns the captured actions into a skill
each run records exactly which version it used
if a selector matches nothing by some reason or matches multiple elements, an assertion fails, or a login screen appears unexpectedly, the runner pauses
store skills as plain text so they are easy to read, review, and diff
split retry and repeat after an action has already been sent, if the runner clicks submit and the expected confirmation doesn't appear, retry checks for it again, and repeat sends the click again and takes a separate button press
storing generated scripts because it would be harder to see what the browser was about to execute
user can try a draft in the current tab before saving it, so can catch things like a selector pointing to the wrong button