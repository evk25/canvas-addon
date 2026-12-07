# Canvas Quick Peek

A lightweight Firefox / Zen Browser addon for Canvas LMS that shows assignment details in a small floating card at your cursor while on a course **Modules** or **Assignments** page.

## What It Shows

- **Assignment Name**
- **Due Date**
- **Points** (total available)
- **Grade** (your score and percentage, if graded)

Click any value to copy it, or click **Copy Row** to copy all fields as tab-separated values for a spreadsheet or grade calculator.

## Controls

- Hover over an assignment row and press **`q`** (customizable in the toolbar popup) to open the card at your pointer.
- Press **`q`** again over another assignment to replace the card, or press **`Esc`**, click **`×`**, or click outside to close it.

## How to Run (Zen / Firefox)

1. Open `about:debugging#/runtime/this-firefox` in Zen or Firefox.
2. Click **Load Temporary Add-on...**.
3. Select `manifest.json` from this repository.
4. Open a Canvas course **Modules** or **Assignments** page, hover over an assignment, and press **`q`**.

## Tests

```sh
node --test test/canvas.test.js
```
