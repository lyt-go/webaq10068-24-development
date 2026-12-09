
// 工作台一次只加载一个模块：领域模块按模块名懒加载，别的模块的业务校验与聚合
// 不再因为共享的 domainFor 而被打进首屏脚本。
const LOADERS: Record<string, () => Promise<unknown>> = {
  filtr: () => import('./filtr'),
  domain: () => import('./domain'),
  script: () => import('./script'),
  csp: () => import('./csp'),
  violation: () => import('./violation'),
  inject: () => import('./inject'),
  sandbox: () => import('./sandbox'),
  iframe: () => import('./iframe'),
  cookie: () => import('./cookie'),
  redirect: () => import('./redirect'),
  form: () => import('./form'),
  storage: () => import('./storage'),
  worker: () => import('./worker'),
  eval: () => import('./eval'),
  nav: () => import('./nav'),
  protoc: () => import('./protoc'),
  hash: () => import('./hash'),
  sink: () => import('./sink'),
}

const loaded = new Map<string, unknown>()

/** 当前页面的领域模块；同一模块只加载一次。 */
export async function domainFor(key: string): Promise<any> {
  if (!LOADERS[key]) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return import(`./${key}`)
}
