import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Env } from "../types.js";
import { registerSearchComponents } from "./arcrun_search_components.js";
import { registerPublishComponent } from "./arcrun_publish_component.js";
import { registerSearchWorkflows } from "./arcrun_search_workflows.js";
import { registerListComponents } from "./arcrun_list_components.js";
import { registerGetComponent } from "./arcrun_get_component.js";
import { registerGetComponentGuide } from "./arcrun_get_component_guide.js";
import { registerCreateTag } from "./arcrun_create_tag.js";
import { registerListTags } from "./arcrun_list_tags.js";
import { registerDeleteTag } from "./arcrun_delete_tag.js";
import { registerTagResource } from "./arcrun_tag_resource.js";
import { registerUntagResource } from "./arcrun_untag_resource.js";
import { registerGetGuiContext } from "./arcrun_get_gui_context.js";
import { registerReportFeedback } from "./arcrun_report_feedback.js";
import { registerAllIntrospectionTools } from "./arcrun_introspection.js";
import { registerAllWorkflowCrudTools } from "./arcrun_workflow_crud.js";
import { registerAllSkillExampleTools } from "./arcrun_skills_examples.js";
import { registerAllRecipeTools } from "./arcrun_recipe.js";
import { registerAllKbdbDataTools } from "./kbdb_data.js";
import { registerAllKbdbGraphTools } from "./kbdb_graph.js";
import { registerAllKbdbMapTools } from "./kbdb_map.js";
import { registerWhoami } from "./arcrun_whoami.js";

export function registerAllTools(server: McpServer, env: Env, orgNamespace: string, partnerToken: string) {
  registerSearchComponents(server, env, orgNamespace);
  // 🔴 2026-07-21 leo 拍板停用：零件走 PR、專業等級；recipe/workflow/app 誰都可以做。
  // 這兩個工具對一般使用者是「誤導危機」——搜不到東西時把人推向「去造零件」，
  // 那是最難、最該擋的那條路（總管實測：問 foreach 怎麼用，回傳 TinyGo 寫 WASM 教學）。
  // 想貢獻零件 → 見 Arcrun repo 的 CONTRIBUTING-components.md。
  // registerPublishComponent(server, env, orgNamespace);
  registerSearchWorkflows(server, env, orgNamespace, partnerToken);  // workflow-discovery R2
  registerListComponents(server, env, orgNamespace);
  registerGetComponent(server, env, orgNamespace);
  // registerGetComponentGuide(server, env, orgNamespace);  // 同上，2026-07-21 停用
  registerCreateTag(server, env, orgNamespace);
  registerListTags(server, env, orgNamespace);
  registerDeleteTag(server, env, orgNamespace);
  registerTagResource(server, env, orgNamespace);
  registerUntagResource(server, env, orgNamespace);
  registerGetGuiContext(server, env, orgNamespace);
  // LI SDD M1.3: explicit feedback tool（arcrun_* 命名規範）
  registerReportFeedback(server, env, orgNamespace);
  // LI SDD M2.2: introspection tools (validate / paused / trace / recent executions)
  registerAllIntrospectionTools(server, env);
  // LI SDD M2.2: workflow CRUD (push / list / get / delete / run)
  // 取代早期壞掉的 deploy_workflow（打不存在的 /workflows/deploy endpoint），
  // 以及重複的 list/get workflow（改直問 cypher-executor 真實狀態，不從 KBDB 撈 metadata）。
  registerAllWorkflowCrudTools(server, env);
  // LI SDD M3.2: skills + examples lookup（KBDB-backed）
  // 走 sync-registry-to-kbdb.py 把 registry/{skills,examples} 同步進 KBDB
  registerAllSkillExampleTools(server, env);
  // kbdb-base §7.5.i: recipe 公庫/私庫工具（與 CLI 六能力對齊，rule 07 §5 MCP 不落後）
  registerAllRecipeTools(server, env);
  // kbdb-base Phase 9.1: KBDB 資料層薄殼（template/record/query/search，HANDOFF §2）
  // 鐵律：不提供建表/SQL tool，AI 只有 template+slot 可用（類 Supabase 萬用表）
  registerAllKbdbDataTools(server, env);
  // issue #68: KBDB graph 查詢薄殼（kbdb_graph_neighbors，調 /q/:ns/graph_neighbors 同步查詢端點）
  // 補齊 D17「KBDB MCP＝RAG 套餐」第三模式：關鍵字/語義之外的圖（關係遍歷）
  registerAllKbdbGraphTools(server, env, orgNamespace);
  // library-map SDD M4（Arcrun#39）: 藏書地圖薄殼（kbdb_get_map，調 kbdb GET /map／/map/:library）
  // retrieval 第一站：先看地圖定位庫，再 search/graph 進庫（design §6）
  registerAllKbdbMapTools(server, env);
  // §7.8 P1 D2: whoami（與 CLI acr whoami 對齊，AI 不繞 CLI 自己 curl 猜帳號）
  registerWhoami(server, env, orgNamespace);
}
