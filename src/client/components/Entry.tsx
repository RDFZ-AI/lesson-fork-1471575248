interface Props {
  open: boolean;
  onClose: () => void;
}
export function LoginRequired({ open, onClose }: Props) {
  if (!open) return null;
  const hosted = location.pathname.startsWith("/lesson-app/");
  return (
    <div className="login-modal" id="loginModal" role="dialog" aria-modal="true" aria-labelledby="loginTitle">
      <div className="login-card">
        <div className="brand" id="loginTitle">需要学校平台登录</div>
        <p className="lead">发布、领取和个人消息使用学校平台里的姓名和班级。</p>
        {hosted ? <button type="button" className="btn btn-primary" onClick={() => {
          onClose();
          window.frameElement?.dispatchEvent(new CustomEvent("rdfz:lesson-identity"));
        }}>学校平台登录</button> : <p className="lead">请通过学校平台打开课件，或联系本站管理员。</p>}
        <button type="button" className="btn btn-primary" id="btnCloseLogin" style={{ width: "100%" }} onClick={onClose}>返回浏览</button>
      </div>
    </div>
  );
}
