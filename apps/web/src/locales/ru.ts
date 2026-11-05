import type { en } from "./en.js";

// Built apart from the annotated export because Russian needs plural forms that
// English lacks, and a type check on the object itself would call them excess.
const strings = {
  nav: {
    label: "Основное меню",
    myGames: "Мои игры",
    diary: "Дневник",
    stats: "Статистика",
    search: "Поиск",
    account: "Аккаунт",
    connections: "Подключения",
    settings: "Настройки",
    server: "Управление сервером",
    signOut: "Выйти",
  },
  search: {
    label: "Найти или добавить игру",
  },
  home: {
    connectLibrary: "Подключить библиотеку",
    findFirstGame: "Найти первую игру",
  },
  section: {
    empty: "Раздел пока пуст.",
  },
  notFound: {
    title: "Страница не найдена",
  },
  error: {
    title: "Не удалось открыть страницу",
    retry: "Повторить",
    serverDown: "Сервер не отвечает.",
  },
  form: {
    nameLabel: "Имя",
    emailLabel: "Почта",
    passwordLabel: "Пароль",
    showPassword: "Показать пароль",
    name: "Введите имя, до 50 символов.",
    email: "Введите правильную почту.",
    password: "От 8 до 128 символов.",
    passwordRequired: "Введите пароль.",
    saveFailed: "Не удалось сохранить. Повторите.",
  },
  login: {
    title: "Вход",
    submit: "Войти",
    forgot: "Забыли пароль? Попросите администратора прислать ссылку для сброса.",
    invalid: "Неверная почта или пароль.",
    failed: "Не удалось войти. Повторите.",
    tooMany_one: "Слишком много попыток. Повторите через {{count}} минуту.",
    tooMany_few: "Слишком много попыток. Повторите через {{count}} минуты.",
    tooMany_many: "Слишком много попыток. Повторите через {{count}} минут.",
    tooMany_other: "Слишком много попыток. Повторите через {{count}} минуты.",
    sessionMayRemain: "Сессия могла остаться активной.",
  },
  setup: {
    title: "Настройка",
    submit: "Создать аккаунт",
  },
  settings: {
    profile: "Профиль",
    email: "Почта",
    password: "Пароль",
    devices: "Устройства",
    newEmail: "Новая почта",
    currentPassword: "Текущий пароль",
    newPassword: "Новый пароль",
    saveName: "Сохранить имя",
    saveEmail: "Сменить почту",
    savePassword: "Сменить пароль",
    signOutOthers: "Выйти на других устройствах",
    saved: "Сохранено.",
    passwordChanged: "Пароль изменён. Другие устройства отключены.",
    saveFailed: "Не сохранилось. Повторите.",
    wrongPassword: "Неверный пароль.",
    emailTaken: "Эта почта уже занята.",
    noOtherDevices: "Других устройств нет.",
    devicesSignedOut: "Другие устройства отключены.",
  },
};

export const ru: typeof en = strings;
