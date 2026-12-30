import { useQuery } from '@tanstack/react-query';
import type { Channel } from '@squadhub/shared';
import ChatIcon from './ChatIcon';
import api from '../../../services/api';
import { useSpace } from '../../../hooks/useSpaces';
import { useFolder } from '../../../hooks/useFolderTasks';

type ContainerType = 'space' | 'folder' | 'list';

/**
 * Shown in the chat header when the active channel is linked to a PM container.
 * Renders an "Open {container}" button that navigates back to that list / folder
 * / space — the reverse direction of the container header's "Chat" button.
 */
export default function ChannelContainerLink({
  channel,
  onOpen,
}: {
  channel: Channel | undefined;
  onOpen: (type: ContainerType, id: string) => void;
}) {
  const type = channel?.linked_resource_type as ContainerType | undefined;
  const id = channel?.linked_resource_id || null;

  const space = useSpace(type === 'space' ? id : null);
  const folder = useFolder(type === 'folder' ? id : null);
  const list = useQuery<{ name: string }>({
    queryKey: ['list', id],
    queryFn: async () => {
      const res = await api.get(`/pm/lists/${id}`);
      return res.data.data;
    },
    enabled: type === 'list' && !!id,
  });

  if (!type || !id) return null;

  const name =
    type === 'space' ? space.data?.name : type === 'folder' ? folder.data?.name : list.data?.name;
  const label = type.charAt(0).toUpperCase() + type.slice(1);

  return (
    <button
      type="button"
      className="sqc-pill"
      onClick={() => onOpen(type, id)}
      title={`Open the linked ${type}`}
    >
      <ChatIcon name="folder" size={16} />
      <span className="sqc-pill__label">{name || `Open ${label}`}</span>
    </button>
  );
}
