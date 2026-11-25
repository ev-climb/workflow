import { expect, test, type Locator, type Page } from '@playwright/test'
import { DOING, DOING_CARDS, PASSWORD, TODO, TODO_CARDS } from './fixture.ts'
import { seed } from './seed.ts'

test.beforeEach(seed)

/**
 * Доски приходят с сервера, и клиент их не перечитывает. Признак ожившей страницы —
 * первый запрос календаря: он уходит из эффекта, то есть после гидратации. Ждём его
 * до жеста, чтобы тот не пришёлся на страницу без обработчиков.
 */
async function opened(page: Page, go: () => Promise<unknown>) {
  const calendar = page.waitForResponse((r) => r.url().includes('/api/calendar/dues'))
  await go()
  await calendar
  await expect(page.locator('section[data-slot="top"]')).toBeVisible()
}

async function signIn(page: Page) {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login/)
  await page.getByPlaceholder('Пароль').fill(PASSWORD)
  await opened(page, () => page.getByRole('button', { name: 'Войти' }).click())
}

/** Список верхнего слота по названию. */
function column(page: Page, title: string): Locator {
  return page
    .locator('section[data-slot="top"] section')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
}

const cards = (page: Page, list: string) => column(page, list).locator('article')

const cardTitle = (card: Locator) => card.locator('p').first().innerText()

test('редактировать текущий Focus из прошедшего дня', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Назад', exact: true }).click()
  await page.getByRole('button', { name: 'Заметки', exact: true }).click()

  const focus = page.getByRole('region', { name: 'Focus', exact: true })
  await expect(focus.getByRole('heading', { name: 'Focus' })).toBeVisible()
  await expect(focus.getByText('В этот день пунктов ещё не было.')).toBeVisible()
  await focus.getByRole('button', { name: 'Редактировать Focus' }).press('Enter')
  await expect(focus.getByText('Состав на сегодня')).toBeVisible()

  await focus.getByRole('button', { name: '+ Новый пункт' }).click()
  const input = focus.getByRole('textbox', { name: 'Новый пункт' })
  await input.fill('Пройтись')
  await input.press('Enter')
  await focus.getByRole('button', { name: 'Переименовать пункт «Пройтись»' }).press('Enter')
  const rename = focus.getByRole('textbox', { name: 'Текст пункта' })
  await rename.fill('Пройтись утром')
  await rename.press('Enter')
  await expect(focus.getByRole('button', { name: 'Переименовать пункт «Пройтись утром»' })).toBeVisible()

  await focus.getByRole('button', { name: 'Готово' }).click()
  await expect(focus.getByText('В этот день пунктов ещё не было.')).toBeVisible()
  await focus.getByRole('button', { name: 'Редактировать Focus' }).click()
  const remove = focus.getByRole('button', { name: 'Удалить пункт «Пройтись утром»' })
  await remove.press('Enter')
  await expect(remove).toHaveCount(0)
})

/**
 * Порог сенсора — 5 пикселей, и промежуточные шаги обязательны: одним прыжком мыши
 * dnd-kit жест за перетаскивание не считает.
 */
async function drag(page: Page, from: Locator, to: Locator) {
  const source = await from.boundingBox()
  const target = await to.boundingBox()
  if (!source || !target) throw new Error('перетаскивать нечего: элемента нет на экране')

  const x = source.x + source.width / 2
  const y = source.y + source.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 12, y + 12, { steps: 5 })
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 15 })
  await page.mouse.up()
}

/**
 * dnd-kit объявляет вслух, что подняло карточку и выбрало цель. До этого мерки целей
 * не сняты, и стрелка, нажатая раньше, уходит вхолостую.
 */
const grabbed = (page: Page) =>
  expect(page.locator('[id^="DndLiveRegion"]')).toContainText('moved over')

/**
 * Карточка встаёт на место мгновенно, а запрос уходит следом: без ожидания ответа
 * перезагрузка обрывает его навигацией, и проверка «пережило F5» ничего не проверяет.
 */
async function saved(page: Page, move: () => Promise<void>, path = '/api/cards/') {
  const response = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().includes(path),
  )
  await move()
  expect((await response).ok()).toBe(true)
}

test('войти, перетащить карточку мышью в соседний список, найти её там после перезагрузки', async ({
  page,
}) => {
  await signIn(page)

  const moved = TODO_CARDS[0]
  await expect(cards(page, TODO)).toHaveCount(TODO_CARDS.length)
  await expect(cards(page, DOING)).toHaveCount(DOING_CARDS.length)

  await saved(page, () =>
    drag(page, cards(page, TODO).filter({ hasText: moved }), cards(page, DOING).first()),
  )

  await expect(cards(page, TODO)).toHaveCount(TODO_CARDS.length - 1)
  await expect(cards(page, DOING)).toHaveCount(DOING_CARDS.length + 1)
  await expect(cards(page, DOING).filter({ hasText: moved })).toHaveCount(1)

  await opened(page, () => page.reload())

  await expect(cards(page, DOING).filter({ hasText: moved })).toHaveCount(1)
  await expect(cards(page, TODO).filter({ hasText: moved })).toHaveCount(0)
})

test('переставить карточку с клавиатуры', async ({ page }) => {
  await signIn(page)

  const todo = cards(page, TODO)
  const first = await cardTitle(todo.nth(0))
  const second = await cardTitle(todo.nth(1))

  await saved(page, async () => {
    const card = todo.nth(0)
    await card.focus()
    await page.keyboard.press('Space')
    // подъём доходит до dnd-kit не мгновенно, а до него стрелка уходит вхолостую
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await grabbed(page)
    await page.keyboard.press('ArrowDown')
    // сосед отъехал — значит новая цель дошла до dnd-kit, и отпускать уже не рано
    await expect(todo.nth(1)).not.toHaveCSS('transform', 'none')
    await page.keyboard.press('Space')
  })

  await expect(todo.nth(0)).toContainText(second)
  await expect(todo.nth(1)).toContainText(first)

  await opened(page, () => page.reload())

  await expect(todo.nth(0)).toContainText(second)
  await expect(todo.nth(1)).toContainText(first)
})

/** Названия списков верхнего слота слева направо. */
const columnTitles = (page: Page) =>
  page.locator('section[data-slot="top"] section h3').allInnerTexts()

test('переставить список мышью и найти его на новом месте после перезагрузки', async ({
  page,
}) => {
  await signIn(page)

  expect(await columnTitles(page)).toEqual([TODO, DOING])

  await saved(
    page,
    () => drag(page, column(page, TODO).locator('header'), column(page, DOING).locator('header')),
    '/api/lists/',
  )

  expect(await columnTitles(page)).toEqual([DOING, TODO])

  await opened(page, () => page.reload())

  expect(await columnTitles(page)).toEqual([DOING, TODO])
})

const NOTE = 'Купить билеты'

test('завести заметку в шторке и перетащить её в колонку доски', async ({ page }) => {
  await signIn(page)

  await page.getByRole('button', { name: 'Заметки', exact: true }).click()
  const drawer = page.getByRole('complementary', { name: 'Заметки' })

  await drawer.getByRole('button', { name: '+ Заметка' }).click()
  await drawer.getByLabel('Заголовок заметки').fill(NOTE)
  await drawer.getByLabel('Текст заметки').fill('туда и обратно')
  await drawer.getByRole('button', { name: 'Готово' }).click()

  const note = drawer.locator('li').filter({ hasText: NOTE })
  await expect(note).toHaveCount(1)

  await drag(page, note, cards(page, TODO).first())

  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Заголовок')).toHaveValue(NOTE)
  await dialog.getByRole('button', { name: 'Создать' }).click()

  // заметка уехала в архив: по умолчанию отметка в окне стоит
  await expect(drawer.locator('li').filter({ hasText: NOTE })).toHaveCount(0)
  await expect(cards(page, TODO)).toHaveCount(TODO_CARDS.length + 1)

  await opened(page, () => page.reload())
  await expect(cards(page, TODO).filter({ hasText: NOTE })).toHaveCount(1)
})

const FILE = 'смета за квартал.txt'
const FILE_BODY = 'две строки\nи ещё одна\n'

test('прицепить файл к карточке, скачать его и удалить', async ({ page }) => {
  await signIn(page)

  await cards(page, TODO).first().click()
  const section = page
    .getByRole('dialog')
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Вложения', exact: true }) })
  await expect(section).toContainText('пусто')

  const chooser = page.waitForEvent('filechooser')
  await section.getByRole('button', { name: 'Добавить' }).click()
  await (await chooser).setFiles({
    name: FILE,
    mimeType: 'text/plain',
    buffer: Buffer.from(FILE_BODY),
  })

  const link = section.getByRole('link', { name: FILE })
  await expect(link).toBeVisible()

  // имя с пробелами и кириллицей проверяет обе половины content-disposition
  const download = page.waitForEvent('download')
  await link.click()
  expect((await download).suggestedFilename()).toBe(FILE)

  await opened(page, () => page.reload())
  await cards(page, TODO).first().click()
  await expect(section.getByRole('link', { name: FILE })).toBeVisible()

  await section.getByRole('button', { name: `Удалить вложение «${FILE}»` }).click()
  await section.getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(section).toContainText('пусто')
})
