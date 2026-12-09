import { expect, test, type Locator, type Page } from "@playwright/test"
import { sessionHref } from "../utils/app"
import { openPaletteWorkspace } from "../utils/command-palette"
import { expectSessionTitle } from "../utils/waits"
import { mockWorkspace, openSettings } from "../utils/workspace"

// Headless Chromium hides scrollbars by default, so a native scrollbar would take no width and the contract below
// could not fail.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } })

async function geometry(viewport: Locator, row: Locator) {
  return viewport.evaluate(
    (element: HTMLElement, item) => {
      const box = element.getBoundingClientRect()
      const rect = item!.getBoundingClientRect()

      return {
        overflow: element.scrollHeight > element.clientHeight,
        scrollbar: element.offsetWidth - element.clientWidth,
        start: Math.round(rect.left - box.left),
        end: Math.round(box.right - rect.right),
      }
    },
    await row.elementHandle(),
  )
}

const surfaces = [
  {
    name: "a search list",
    async open(page: Page) {
      await openPaletteWorkspace(page)
      await page.route(/\/api\/fs\/find\?/, (route) =>
        route.fulfill({
          json: {
            data: Array.from({ length: 23 }, (_, index) => ({ path: `Overflowing result ${index}.txt`, type: "file" })),
          },
        }),
      )
      await page.keyboard.press("ControlOrMeta+Shift+P")
      const dialog = page.getByRole("dialog")
      const input = dialog.getByRole("combobox")
      await input.fill("Overflowing")
      await expect(dialog.getByRole("option")).toHaveCount(23)

      return {
        viewport: dialog.locator('[data-slot="search-list-scroll"]'),
        row: dialog.getByRole("option", { name: /Overflowing result 0/ }),
      }
    },
  },
  {
    name: "a select",
    async open(page: Page) {
      const view = await openSettings(page, { name: "Menu scrollbars" })
      await view.settings.locator('[data-action="settings-language"]').click()
      const listbox = page.getByRole("listbox")
      await expect(listbox.getByRole("option", { name: "English", exact: true })).toBeVisible()

      return {
        viewport: page.locator('[data-slot="select-v2-content"] [data-component="menu-scroll"] > [data-scrollable]'),
        row: listbox.getByRole("option", { name: "English", exact: true }),
      }
    },
  },
]

for (const surface of surfaces) {
  test(`${surface.name} overlays its scrollbar so rows keep equal insets while it overflows`, async ({ page }) => {
    const list = await surface.open(page)

    const overlaid = await geometry(list.viewport, list.row)
    expect(overlaid.overflow).toBe(true)
    expect(overlaid.scrollbar).toBe(0)
    expect(overlaid.end).toBe(overlaid.start)

    await page.emulateMedia({ forcedColors: "active" })
    await expect.poll(async () => (await geometry(list.viewport, list.row)).scrollbar).toBeGreaterThan(0)
  })
}

// The user approves every command in this list, so unlike menus it shows a scrollbar when more are below.
test("the permission dock shows a scrollbar while its command list overflows", async ({ page }) => {
  const workspace = await mockWorkspace(page, {
    name: "Permission scrollbar",
    sessionPermissions: {
      ses_permission_scrollbar: [
        {
          id: "permission-long",
          sessionID: "ses_permission_scrollbar",
          permission: "shell",
          patterns: Array.from({ length: 40 }, (_, index) => `echo step-${index + 1}`),
          metadata: {},
          always: [],
        },
      ],
    },
  })

  await page.goto(sessionHref(workspace.sessions[0]!.id))
  await expectSessionTitle(page, "Permission scrollbar")

  const list = page.locator('[data-component="dock-prompt"][data-kind="permission"] [data-slot="permission-patterns"]')
  await expect(list.locator("code")).toHaveCount(40)

  const size = await list.evaluate((element: HTMLElement) => ({
    overflow: element.scrollHeight > element.clientHeight,
    scrollbar: element.offsetWidth - element.clientWidth,
  }))

  expect(size.overflow).toBe(true)
  expect(size.scrollbar).toBeGreaterThan(0)
})
