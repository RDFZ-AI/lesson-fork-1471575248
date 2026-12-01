<!-- RDFZ lesson integration -->
# 拾光课件接入说明

本候选使用 class 模式和官方 rdfz-runtime/server.cjs。build 先执行 Vite，再由 scripts/build-server.mjs 将 hosted.ts、官方 SDK 和业务代码打包至 dist/server/index.mjs；静态资源在 dist/public，并生成 intro.html。sharp 的 JavaScript 已打入服务入口，构建脚本将目标平台的原生模块和 libvips 复制到 dist/server/node_modules。部署时将 dist/server 和 dist/public 分别发布为 server 和 public。静态首页作为无需学生或教师身份的健康检查，不初始化业务目录、不获取锁。

平台请求由 startLessonApplication 校验，hosted.ts 仅将已确认身份且具有 dataScope.dataRoot 的业务请求转交内部 Express。每次内部请求通过一次性随机键绑定自己的上下文，AsyncLocalStorage 解析当前学生或教师；客户端身份头不参与授权。平台 guest 也是已确认的平台学生身份，映射到应用 student；没有 context.student 和 context.teacher 才是匿名。teacher 映射到原有 admin，复用管理交付界面，没有新建教师后台或公共终端授权。

FileStore、LostStore、MessageStore、BatchStore、上传 tmp/uploads、审核 staging、反馈、每日匹配状态和消息均归属于宿主给出的 dataRoot。每个根目录复用一个初始化 promise、目录锁和调度器，初始化失败可重试。调度器只持有本作用域业务数据与原供应商配置，不保存请求身份。退出先排空内部请求、停止任务，再释放存储锁。匿名请求仅可读取会话与健康信息，静态页面不提供业务数据。

前端在 frameElement 派发 rdfz:lesson-identity，detail 含服务端返回的 student、teacher。仅接收同源父窗口发来的 rdfz:lesson-identity-changed；随后重新加载页面并重读会话，清除旧身份状态。paths.ts 从当前地址保留教师挂载前缀。原 /uploads 图片地址在客户端转换为 /api/private-uploads，宿主鉴权后按当前作用域读取，沿用原有审核和撤下检查。

模型按调用点处理：ai.ts 的识图和口述字段提取通过请求内 platformFetch 转成 runtimeServices.chatCompletion，保留提示词、字段解析及原有错误处理；图像转换为 SDK 的 image/data/mimeType 格式。moderation/review.ts 的寻物审核通过相同适配器调用；原 found-write.ts 的 texts/images 审核在 hosted.ts 中读取当前作用域的实际临时照片或已有图片，使用现有审核系统提示词和 parseReviewModelOutput，异常继续返回 unavailable，不绕过审核。

matching/ai.ts 的每日配对由 matching/scheduler.ts 定时启动，没有有效请求身份，保留原 DeepSeek 调用、提示词、超时、批次幂等与错误记录，需要原供应商服务端配置。不得给定时器保存 runtimeServices 或借用已结束请求。以后若宿主提供任务身份，可在任务有效上下文中调用 runtimeServices.chatCompletion({messages:[{role:'user',content:prompt}],maxTokens:800,timeoutMs:40000,signal})，读取 result.content 并继续使用 parseMatchResponse 校验候选。当前 SDK 没有后台任务身份接口。

官方契约没有跨学生名单查询接口，directory/students 和教师 deliver、claim/correct 的领取人查询继续明确返回 unavailable，不接受自报姓名建立账号。其他教师操作复用原有权限检查。需要维护者在宿主提供可信名单查询能力后接入 lookupStudent；不能把帖子或领取意向当作权威学生目录。

没有宿主令牌时仍运行原 index.ts，保留 standalone 原身份、供应商配置和目录规则。原界面的部分“登录尚未接入”说明及 SessionView 的 pending 类型仍属于历史文案/类型，平台实际会话由 hosted.ts 返回 ready；应在后续界面整理中统一。原 tests/lesson-runtime.mjs 假设业务请求无需宿主令牌且匿名可写反馈，不能作为本候选已通过的验证证据。验证重点包括双班级目录隔离、同一作用域不同用户连续请求、教师前缀下的 API 与图片、匿名拒绝读写、身份切换、退出释放锁，以及独立发布包中的 sharp 加载。
