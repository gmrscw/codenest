"""Two people working in one room, in two real browsers.

Start Codenest, then: pip install pytest playwright && playwright install chromium
BASE_URL=http://localhost:8080 pytest e2e
"""

import os
import re
import uuid

import pytest
from playwright.sync_api import Browser, Page, expect, sync_playwright

BASE_URL = os.getenv("BASE_URL", "http://localhost:8080")
SHOTS = os.getenv("SCREENSHOTS")


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM") or None)
        yield browser
        browser.close()


def person(browser: Browser, name: str, **options) -> Page:
    page = browser.new_context(
        viewport=options.pop("viewport", {"width": 1440, "height": 860}), **options
    ).new_page()
    page.problems = []
    page.on("pageerror", lambda error: page.problems.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.goto(BASE_URL)
    page.get_by_role("button", name="Create an account").click()
    page.get_by_label("Name").fill(name)
    page.get_by_label("Email").fill(f"{uuid.uuid4().hex}@example.com")
    page.get_by_label("Password").fill("correct horse battery")
    page.get_by_role("button", name="Create account").click()
    expect(page.get_by_role("button", name="New room")).to_be_visible()
    return page


def create_room(page: Page, name: str, visibility: str = "Private") -> str:
    page.get_by_role("button", name="New room").click()
    page.get_by_label("Name", exact=True).fill(name)
    page.get_by_label(re.compile(f"^{visibility}")).check()
    page.get_by_role("button", name="Create room").click()
    expect(code(page)).to_contain_text("greet")
    return page.url


def invite_link(page: Page) -> str:
    page.get_by_role("button", name="Share").click()
    link = page.get_by_label("Invite link").input_value()
    page.get_by_role("button", name="Close", exact=True).click()
    return link


def code(page: Page):
    return page.locator(".monaco-host .view-lines")


def replace_code(page: Page, text: str) -> None:
    code(page).click()
    page.keyboard.press("ControlOrMeta+A")
    page.evaluate(
        """text => {
          const data = new DataTransfer(); data.setData('text/plain', text);
          document.activeElement.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true}));
        }""",
        text,
    )


def shot(page: Page, name: str) -> None:
    if SHOTS:
        page.screenshot(path=f"{SHOTS}/{name}.png")


def test_two_people_in_one_room(browser):
    meera, jonas = person(browser, "Meera"), person(browser, "Jonas <b>'\"\\")
    room_url = create_room(meera, "Sorting practice")

    # Private rooms are invisible without an invitation.
    jonas.goto(room_url)
    expect(jonas.get_by_text("This room is not available")).to_be_visible()
    jonas.goto(invite_link(meera))
    expect(code(jonas)).to_contain_text("greet")

    # Edits travel both ways.
    replace_code(meera, "items = []\nprint(items[0])\n")
    expect(code(jonas)).to_contain_text("items[0]")
    code(jonas).click()
    jonas.keyboard.press("ControlOrMeta+End")
    jonas.keyboard.type("# from Jonas")
    expect(code(meera)).to_contain_text("# from Jonas")

    # Undo takes back your own typing only.
    meera.keyboard.press("ControlOrMeta+Z")
    expect(code(meera)).to_contain_text("greet")
    expect(code(meera)).to_contain_text("# from Jonas")
    meera.keyboard.press("ControlOrMeta+Shift+Z")
    expect(code(meera)).to_contain_text("items[0]")

    # Cursors carry the person's name.
    meera.wait_for_function(
        """() => [...document.querySelectorAll("[class*=yRemoteSelectionHead-]")]
          .some(node => getComputedStyle(node, "::after").content.includes("Jonas"))""",
        timeout=5000,
    )

    # A run is shared, and a failing one can be handed to the assistant.
    meera.get_by_role("button", name="Run", exact=True).click()
    expect(jonas.locator(".output-body")).to_contain_text("IndexError", timeout=30_000)
    expect(jonas.locator(".run-note")).to_contain_text("run by Meera")

    # Chat arrives live, with an unread count when the panel is closed.
    jonas.get_by_role("button", name="Chat").click()
    meera.get_by_label("Message", exact=True).fill("Empty list, my mistake <i>")
    meera.keyboard.press("Enter")
    expect(jonas.get_by_role("button", name="Chat, 1 unread")).to_be_visible()
    jonas.get_by_role("button", name="Chat, 1 unread").click()
    expect(jonas.get_by_text("Empty list, my mistake <i>")).to_be_visible()
    shot(meera, "room")

    # Files appear for everyone.
    jonas.get_by_role("button", name="New file").click()
    jonas.get_by_label("File name").fill("lib/util.py")
    jonas.keyboard.press("Enter")
    jonas.keyboard.type("x = 1")
    meera.get_by_role("button", name="util.py").first.click()
    expect(code(meera)).to_contain_text("x = 1")
    meera.get_by_role("button", name="Rename lib/util.py").click()
    meera.get_by_label("File name").fill("lib/tools.py")
    meera.keyboard.press("Enter")
    expect(jonas.get_by_role("button", name="tools.py").first).to_be_visible()
    expect(code(jonas)).to_contain_text("x = 1")

    # Versions: save, change, compare, restore.
    meera.get_by_role("button", name="Version history").click()
    meera.get_by_label("Version name").fill("Before cleanup")
    meera.get_by_role("button", name="Save version").click()
    expect(meera.get_by_role("button", name="Before cleanup")).to_be_visible()
    jonas.get_by_role("button", name="Delete lib/tools.py").click()
    jonas.get_by_role("button", name="main.py").first.click()
    replace_code(jonas, "print('all gone')\n")
    expect(meera.locator(".editor-tab")).to_have_count(1)
    expect(code(meera)).to_contain_text("all gone")
    meera.get_by_role("button", name="Before cleanup").click()
    expect(meera.locator(".diff-host .view-lines").first).to_contain_text("x = 1")
    meera.get_by_label("File", exact=True).select_option("main.py")
    expect(meera.locator(".diff-host .view-lines").last).to_contain_text("all gone")
    shot(meera, "compare")
    meera.get_by_role("button", name="Restore this version").click()
    expect(code(jonas)).to_contain_text("items[0]")
    expect(jonas.get_by_role("button", name="tools.py").first).to_be_visible()

    # Changing a role applies at once, without a reload.
    meera.get_by_role("button", name="Share").click()
    meera.get_by_label(re.compile("^Role of Jonas")).select_option("viewer")
    expect(jonas.get_by_text("View only")).to_be_visible()
    code(jonas).click()
    jonas.keyboard.type("should not appear")
    expect(code(meera)).not_to_contain_text("should not appear")
    shot(meera, "share")
    meera.get_by_role("button", name="Remove").click()
    expect(jonas.get_by_text("This room is not available")).to_be_visible()
    meera.get_by_role("button", name="Close", exact=True).click()

    # Nothing is lost on reload.
    expect(meera.get_by_text("All changes saved")).to_be_visible()
    meera.reload()
    expect(code(meera)).to_contain_text("items[0]")
    assert not meera.problems and not jonas.problems, (meera.problems, jonas.problems)


def test_offline_edits_are_merged(browser):
    meera, jonas = person(browser, "Meera"), person(browser, "Jonas")
    create_room(meera, "Train ride")
    jonas.goto(invite_link(meera))
    expect(code(jonas)).to_contain_text("greet")
    replace_code(meera, "one\ntwo\n")
    expect(code(jonas)).to_contain_text("two")
    # Cut Jonas's live connection by dropping every socket he opens.
    jonas.context.set_offline(True)
    code(jonas).click()
    jonas.keyboard.press("ControlOrMeta+End")
    jonas.keyboard.type("offline line")
    code(meera).click()
    meera.keyboard.press("ControlOrMeta+Home")
    meera.keyboard.type("online line ")
    jonas.context.set_offline(False)
    for page in (meera, jonas):
        expect(code(page)).to_contain_text("online line one", timeout=40_000)
        expect(code(page)).to_contain_text("offline line", timeout=40_000)


def test_public_room_and_program_input(browser):
    meera, visitor = person(browser, "Meera"), person(browser, "Visitor")
    name = f"Open house {uuid.uuid4().hex[:6]}"
    create_room(meera, name, "Public")
    replace_code(meera, "print('Hi ' + input())\n")
    meera.get_by_role("tab", name="Input").click()
    meera.get_by_label("Program input").fill("Ada")
    meera.get_by_role("tab", name="Output").click()
    meera.get_by_role("button", name="Run", exact=True).click()
    expect(meera.locator(".output-body pre")).to_have_text("Hi Ada\n", timeout=30_000)

    visitor.get_by_role("tab", name="Public rooms").click()
    visitor.get_by_label("Search public rooms").fill(name)
    visitor.get_by_role("link", name=re.compile(name)).click()
    expect(code(visitor)).to_contain_text("input()")
    expect(visitor.get_by_text("View only")).to_be_visible()
    expect(visitor.get_by_role("button", name="Run", exact=True)).to_be_disabled()


def test_on_a_phone(browser):
    page = person(browser, "Meera", viewport={"width": 390, "height": 844}, has_touch=True)
    shot(page, "phone-rooms")
    create_room(page, "On the bus")
    shot(page, "phone-code")
    page.get_by_role("button", name="Run", exact=True).click()
    expect(page.locator(".output-body pre")).to_have_text("Hello, Codenest!\n", timeout=30_000)
    shot(page, "phone-output")
    page.get_by_role("button", name="Files").click()
    expect(page.get_by_role("button", name="New file")).to_be_visible()
    width = page.evaluate("document.documentElement.scrollWidth")
    assert width <= 390
    assert not page.problems, page.problems
