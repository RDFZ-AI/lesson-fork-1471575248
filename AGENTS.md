<!-- RDFZ lesson integration -->
# 拾光宿主接入说明

本候选使用官方 rdfz-runtime/server.cjs 的 startLessonApplication。SDK 在构建时由 esbuild 打包，不修改 SDK。实际构建脚本名为 build；Vite 输出 dist/public，服务入口输出 dist/server/index.mjs，sharp 原生运行依赖复制到 dist/server/node_modules。配方仅在候选 recipe 中维护，不同步修改 lesson.application.json。平台运行时工作目录须提供 public 静态目录，由托管发布布局映射 dist/public。

托管入口由 RDFZ_LESSON_ID 选择；standalone 继续执行原 index.ts，保留原身份、目录和供应商配置。健康检查 /api/health 与 /api/session 不初始化文件存储。匿名用户仅能访问静态页、健康检查与会话引导，其余 API 拒绝访问。

每次请求从 SDK context.student 和 context.teacher 映射角色；仅 teacher 映射为现有 admin。平台 guest 不获得正式学生发布或领取权限。教师管理复用现有管理交付面板。教师交付、更正领取人及目录查询经当前请求的 runtimeServices.lookupStudent；absent 保持业务未找到语义，调用失败映射 unavailable。

所有托管文件存储使用已确认的 context.dataScope.dataRoot，包括 items、uploads、feedback、tmp、lost、messages、matching 和 staging。按根目录复用初始化 promise、FileStore 及每日配对调度器；初始化失败清理锁并允许重试。后台任务只持有自身作用域的数据依赖，不保存发起初始化的师生身份。进程退出先停止调度器，再释放存储锁。私有图片通过 /api/uploads 进入 SDK 鉴权和作用域映射，原业务记录中的 /uploads 引用保持兼容。

前端首次加载读取 /api/session，不主动请求登录。用户点击登录按钮时才在 frameElement 派发一次 rdfz:lesson-identity。关闭本地提示不派发事件。身份消息校验父窗口来源与同源 origin，按快照字段排序序列化去重。首次快照和实际身份变化取消旧 API 请求并重新挂载应用，清空表单、相机、列表、详情及角色状态，随后重新读取服务端会话。重复快照不重置页面，不重新导航或刷新 iframe。消息内容不用于服务端授权。API 和图片路径保留教师挂载前缀。

请求内模型迁移通过 platformFetch 对原有非流式供应商适配层转接，保留原提示词、max_tokens、解析及错误处理，将 image_url 数据转换为平台 image 输入，读取结果 content。涉及 src/server/ai.ts 的识图与字段提取，以及 src/server/moderation/review.ts 的当前请求审核。模型输入使用 messages、maxTokens、timeoutMs、signal；不缓存 runtimeServices。

每日配对调用点 src/server/matching/ai.ts 的 createDeepseekMatcher 由 matching/scheduler.ts 定时触发，没有有效请求身份，继续使用原 DeepSeek 配置，不借用初始化请求的 runtimeServices，不关闭每日任务。后续若宿主提供后台任务模型授权，可在该任务入口注入独立授权服务；若增加明确由用户发起且限定当前请求生命周期的配对操作，可使用当前请求服务。例如：const result = await runtimeServices.chatCompletion({ messages: [{ role: 'user', content: prompt }], maxTokens: 800, timeoutMs: 40000, signal: request.signal }); 然后将 result.content 交给既有 parseMatchResponse。

本轮仅完成源码分析和候选文本生成，未执行构建、类型检查、单元测试或浏览器测试。原 tests/lesson-runtime.mjs 使用旧的无 SDK 传输协议，不能作为此候选已验证的依据。维护时需要针对官方宿主验证匿名加载、取消登录、首次及重复快照、同角色学生切换、跨班切换、退出、教师前缀、附件隔离、锁接管、模型失败及每日配对。
