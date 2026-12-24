import { useId } from 'react';
import ModalDialog from './ModalDialog';
export default function NoticeDialog({ title, message, onClose }: { title: string; message: string; onClose: () => void }) {
  const id = useId();
  return <ModalDialog alert labelId={`${id}-title`} descriptionId={`${id}-message`} onClose={onClose}>
    <div className="dialog-content">
      <h2 id={`${id}-title`}>{title}</h2>
      <p id={`${id}-message`}>{message}</p>
      <div className="dialog-actions"><button className="toolbar-button" autoFocus onClick={onClose}>知道了</button></div>
    </div>
  </ModalDialog>;
}
