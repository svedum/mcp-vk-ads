import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TokenStore } from "../auth.js";
import { fail, ok, READ_ONLY } from "./util.js";

/**
 * Auth status only. In-chat start_login / finish_login / logout are removed in
 * the Svedum fork — credentials come from the platform paste or env.
 */
export function registerAuthTools(server: McpServer, tokens: TokenStore): void {
  server.registerTool(
    "auth_status",
    {
      title: "Статус подключения к VK Рекламе",
      annotations: READ_ONLY,
      description:
        "Показывает, подключена ли VK Реклама: есть ли токен, откуда он взят (VK_ADS_TOKEN, paste client_id/secret или сохранённый файл), когда истекает, какой client_id и аккаунт за ним стоят. Ничего не отправляет в сеть, не показывает ни токен, ни client_secret. Вызовите это, если инструменты VK Рекламы отвечают, что подключение не настроено.",
      inputSchema: {},
    },
    async () => {
      try {
        return ok(tokens.status());
      } catch (e) {
        return fail(e);
      }
    },
  );
}
