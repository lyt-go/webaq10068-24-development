import type { ModuleMeta } from './types'

/** 模块元数据按模块拆分存储：工作台只读取当前模块的那一份，首屏不必携带其余 17 个模块的字段与动作表。 */

const TAIL_FIELDS = ['稿件标识', '经手编辑', '登记日期', '备注']
const STATUSES = ['草稿', '待确认', '已确认', '已撤回']
const SUFFIX_ACTIONS = ['提交确认', '撤回记录']

function make(key: string, name: string, desc: string, top: string[], main: string): ModuleMeta {
  return {
    key,
    name,
    entity: name,
    desc,
    fields: [...top, ...TAIL_FIELDS],
    statuses: STATUSES,
    actions: [main, ...SUFFIX_ACTIONS],
    actionTargets: { [main]: '已确认', '提交确认': '待确认', '撤回记录': '已撤回' },
    metrics: [`${name}总数`, `待确认${name}`, `已确认${name}`],
  }
}

export const MODULE_BY_KEY: Map<string, ModuleMeta> = new Map([
  ["filtr", make("filtr", "拦截规则", "编辑核对规则名称与匹配模式后执行启用规则。", ["规则名称", "匹配模式", "生效范围"], "启用规则")],
  ["domain", make("domain", "跨域白名单", "编辑核对域名与通配范围后执行登记白名单。", ["域名", "通配范围", "协议限制"], "登记白名单")],
  ["script", make("script", "脚本标签", "编辑核对标签来源与哈希校验后执行确认标签。", ["标签来源", "脚本摘要", "哈希校验"], "确认标签")],
  ["csp", make("csp", "CSP策略", "编辑核对策略名称与报告端点后执行部署策略。", ["策略名称", "允许来源", "报告端点"], "部署策略")],
  ["violation", make("violation", "违规事件", "编辑核对受侵资源与违规类型后执行记录违规。", ["受侵资源", "违规类型", "发生时刻"], "记录违规")],
  ["inject", make("inject", "注入检测", "编辑核对检测规则与目标元素后执行启动检测。", ["检测规则", "目标元素", "检测时刻"], "启动检测")],
  ["sandbox", make("sandbox", "沙箱隔离", "编辑核对隔离标识与隔离等级后执行确认隔离。", ["隔离标识", "宿主页面", "隔离等级"], "确认隔离")],
  ["iframe", make("iframe", "内嵌框架", "编辑核对框架来源与权限声明后执行确认框架。", ["框架来源", "权限声明", "嵌套深度"], "确认框架")],
  ["cookie", make("cookie", "Cookie策略", "编辑核对站点范围与安全标记后执行确认策略。", ["站点范围", "跨站行为", "安全标记"], "确认策略")],
  ["redirect", make("redirect", "重定向链", "编辑核对起始URL与跳转次数后执行追踪跳转。", ["起始URL", "跳转次数", "最终目标"], "追踪跳转")],
  ["form", make("form", "表单提交", "编辑核对表单编号与提交目标后执行确认提交。", ["表单编号", "提交目标", "字段加密"], "确认提交")],
  ["storage", make("storage", "存储审计", "编辑核对存储类型与数据体积后执行审计存储。", ["存储类型", "键名列表", "数据体积"], "审计存储")],
  ["worker", make("worker", "Worker审查", "编辑核对Worker脚本与终止条件后执行审查Worker。", ["Worker脚本", "消息端口", "终止条件"], "审查Worker")],
  ["eval", make("eval", "eval追踪", "编辑核对调用来源与参数预览后执行追踪eval。", ["调用来源", "参数预览", "异常处理"], "追踪eval")],
  ["nav", make("nav", "导航策略", "编辑核对目标URL与来源验证后执行确认导航。", ["目标URL", "打开方式", "来源验证"], "确认导航")],
  ["protoc", make("protoc", "协议检查", "编辑核对请求URL与证书链后执行检查协议。", ["请求URL", "协议版本", "证书链"], "检查协议")],
  ["hash", make("hash", "资源哈希", "编辑核对资源路径与哈希数值后执行验证哈希。", ["资源路径", "算法名称", "哈希数值"], "验证哈希")],
  ["sink", make("sink", "污点汇集", "编辑核对汇点路径与流经标记后执行汇集污点。", ["汇点路径", "来源分支", "流经标记"], "汇集污点")],
])

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) throw new Error(`没有登记名为 ${key} 的业务模块`)
  return meta
}
