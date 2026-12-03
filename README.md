# `@svedum/mcp-vk-ads`

MCP-сервер для [VK Рекламы](https://ads.vk.ru): кампании (`ad_plan`), группы,
объявления (`banner`), статистика и баланс. Работает по stdio — в
[Сведуме](https://svedum.ru), Cursor, Claude Desktop и любом MCP-клиенте.

Форк [askads/mcp-vk-ads](https://github.com/askads/mcp-vk-ads) под схему входа
Сведума (paste `client_id` + `client_secret`, без in-chat login и без телеметрии
Ask Ads). Браузерный OAuth (`authorization_code`) у VK Ads — только партнёрам;
поэтому подключение идёт через приложение API в самом кабинете.

## Установка

```bash
npx -y @svedum/mcp-vk-ads@0.1.0
```

### Сведум

Плагин каталога: **Персонализация → Подключения**. В кабинете VK Рекламы
откройте **Настройки → Общие → Доступ к API**, скопируйте `client_id` и
`client_secret` (секрет показывают ~10 минут) и вставьте:

```json
{"clientId":"…","clientSecret":"…"}
```

или две строки. Токен живёт ~сутки и продлевается сам; `client_secret` нужен
для refresh и хранится локально только для владельца.

### Внешний MCP-клиент

```json
{
  "mcpServers": {
    "vk-ads": {
      "command": "npx",
      "args": ["-y", "@svedum/mcp-vk-ads@0.1.0"],
      "env": {
        "VK_ADS_CREDENTIALS": "{\"clientId\":\"…\",\"clientSecret\":\"…\"}"
      }
    }
  }
}
```

Альтернатива: `VK_ADS_CLIENT_ID` + `VK_ADS_CLIENT_SECRET`, или готовый
`VK_ADS_TOKEN` (без авто-refresh).

## Инструменты

| Инструмент | Назначение |
|------------|------------|
| `auth_status` | Статус токена (без сети) |
| `list_ad_plans` / `create_ad_plan` / `update_ad_plan` / `ad_plan_action` | Кампании |
| `list_ad_groups` / `create_ad_group` / `update_ad_group` / `ad_group_action` | Группы |
| `list_banners` / `create_banner` / `update_banner` / `banner_action` | Объявления |
| `upload_image` | Медиатека |
| `get_statistics` / `get_balance` / `get_user_info` / `get_throttling` / `get_regions` | Отчёты и справочники |
| `raw_request` | Произвольный запрос (запись — с `confirmWrite`) |

Инструменты `start_login` / `finish_login` / `logout` из upstream **удалены**.

## Переменные окружения

| Переменная | Описание |
|------------|----------|
| `VK_ADS_CREDENTIALS` | Paste Сведума: JSON / две строки / access token |
| `VK_ADS_CLIENT_ID` / `VK_ADS_CLIENT_SECRET` | Пара приложения API |
| `VK_ADS_TOKEN` | Готовый access token (без refresh) |

## Разработка

```bash
npm install
npm test
npm run build
npm start
```

## Происхождение и лицензия

Исходный код и идея инструментов —
[askads/mcp-vk-ads](https://github.com/askads/mcp-vk-ads), автор Aleksandr
Kovalko, лицензия **MIT** (см. [LICENSE](./LICENSE)). Адаптация под paste
Сведума — Svedum.
