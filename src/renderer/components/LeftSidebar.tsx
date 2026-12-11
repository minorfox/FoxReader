import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CornerLeftUp,
  Download,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  FileUp,
  Inbox,
  Library,
  Pencil,
  Plus,
  Quote,
  Search,
  Settings,
  Square,
  Tag as TagIcon,
  Trash2,
  X,
} from 'lucide-react';
import type { Folder, LibraryView, Paper, PaperStatus, Tag } from '../../shared/types';

const TAG_CHIP_STYLES: Record<string, string> = {
  violet: 'bg-violet-50 text-violet-700 border-violet-200',
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rose: 'bg-rose-50 text-rose-700 border-rose-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  cyan: 'bg-cyan-50 text-cyan-700 border-cyan-200',
};

function getTagChipClass(color: string): string {
  return TAG_CHIP_STYLES[color] ?? TAG_CHIP_STYLES.violet;
}

const STATUS_LABEL: Record<PaperStatus, string> = {
  unread: '未读',
  reading: '在读',
  read: '已读',
};

const STATUS_BADGE: Record<PaperStatus, string> = {
  unread: 'bg-slate-100 text-slate-600 hover:bg-slate-200',
  reading: 'bg-violet-100 text-violet-800 hover:bg-violet-200',
  read: 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200',
};

const NEXT_STATUS: Record<PaperStatus, PaperStatus> = {
  unread: 'reading',
  reading: 'read',
  read: 'unread',
};

interface FolderNode extends Folder {
  children: FolderNode[];
}

function buildFolderTree(folders: Folder[]): FolderNode[] {
  const map = new Map<string, FolderNode>();
  for (const folder of folders) {
    map.set(folder.id, { ...folder, children: [] });
  }
  const roots: FolderNode[] = [];
  for (const node of map.values()) {
    if (node.parentId && map.has(node.parentId)) {
      map.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

function flattenFolderTree(
  nodes: FolderNode[],
  depth = 0,
): Array<{ folder: FolderNode; depth: number }> {
  const result: Array<{ folder: FolderNode; depth: number }> = [];
  for (const node of nodes) {
    result.push({ folder: node, depth });
    if (node.children.length > 0) {
      result.push(...flattenFolderTree(node.children, depth + 1));
    }
  }
  return result;
}

interface LeftSidebarProps {
  folders: Folder[];
  folderCounts: Record<string, number>;
  tags: Tag[];
  tagCounts: Record<string, number>;
  totalCount: number;
  unclassifiedCount: number;
  papers: Paper[];
  activeView: LibraryView;
  activeFolderId: string | null;
  activeTagId: string | null;
  statusFilter: PaperStatus | 'all';
  searchQuery: string;
  selectedPaperId: string | null;
  onSelectView: (view: LibraryView, folderId?: string | null) => void;
  onSelectTag: (tagId: string | null) => void;
  onDeleteTag: (tag: Tag) => void;
  onChangeStatusFilter: (status: PaperStatus | 'all') => void;
  onChangeSearch: (query: string) => void;
  onSelectPaper: (paperId: string) => void;
  onPickAndImport: (folderId: string | null) => void;
  onImportFiles: (files: File[], folderId: string | null) => void;
  onCreateFolder: (name: string, parentId: string | null) => Promise<boolean | void>;
  onRenameFolder: (id: string, name: string) => Promise<boolean | void>;
  onMoveFolder: (id: string, parentId: string | null) => Promise<void>;
  onRequestDeleteFolder: (folder: Folder) => void;
  onMovePaperToFolder: (paperId: string, folderId: string | null) => Promise<void>;
  onMovePapersToFolder: (paperIds: string[], folderId: string | null, onDone: () => void) => Promise<void>;
  onEditPaper: (paper: Paper) => void;
  onCopyPaperBibtex: (paper: Paper) => void;
  onRequestDeletePaper: (paper: Paper) => void;
  onExportBatchBibtex: (papers: Paper[], onDone: () => void) => void;
  onRequestBatchDeletePapers: (papers: Paper[], onDone: () => void) => void;
  onChangePaperStatus: (paperId: string, status: PaperStatus) => Promise<void>;
  onOpenSettings: () => void;
}

export function LeftSidebar({
  folders,
  folderCounts,
  tags,
  tagCounts,
  totalCount,
  unclassifiedCount,
  papers,
  activeView,
  activeFolderId,
  activeTagId,
  statusFilter,
  searchQuery,
  selectedPaperId,
  onSelectView,
  onSelectTag,
  onDeleteTag,
  onChangeStatusFilter,
  onChangeSearch,
  onSelectPaper,
  onPickAndImport,
  onImportFiles,
  onCreateFolder,
  onRenameFolder,
  onMoveFolder,
  onRequestDeleteFolder,
  onMovePaperToFolder,
  onMovePapersToFolder,
  onEditPaper,
  onCopyPaperBibtex,
  onRequestDeletePaper,
  onExportBatchBibtex,
  onRequestBatchDeletePapers,
  onChangePaperStatus,
  onOpenSettings,
}: LeftSidebarProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [creatingParentId, setCreatingParentId] = useState<string | null | undefined>(undefined);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [draggingFolderId, setDraggingFolderId] = useState<string | null>(null);

  const [batchMode, setBatchMode] = useState(false);
  const [batchSelectedIds, setBatchSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchMoveOpen, setBatchMoveOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ paper: Paper; x: number; y: number } | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const lastBatchIdxRef = useRef<number | null>(null);
  const submittingCreateRef = useRef(false);
  const submittingRenameRef = useRef(false);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const batchMoveRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const visibleIds = new Set(papers.map((p) => p.id));
    setBatchSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visibleIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
    if (papers.length === 0 && batchMode) {
      setBatchMode(false);
    }
  }, [papers, batchMode]);

  useEffect(() => {
    const clearDragHighlights = () => {
      setDragOverTarget(null);
      setDraggingFolderId(null);
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) {
        setDragOverTarget(null);
      }
    };
    window.addEventListener('dragend', clearDragHighlights, true);
    window.addEventListener('blur', clearDragHighlights);
    window.addEventListener('dragleave', onDragLeave, true);
    return () => {
      window.removeEventListener('dragend', clearDragHighlights, true);
      window.removeEventListener('blur', clearDragHighlights);
      window.removeEventListener('dragleave', onDragLeave, true);
    };
  }, []);

  const exitBatchMode = () => {
    setBatchMode(false);
    setBatchMoveOpen(false);
    setBatchSelectedIds(new Set());
    lastBatchIdxRef.current = null;
  };

  useLayoutEffect(() => {
    if (!contextMenu) return;
    const el = contextMenuRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = el?.offsetWidth || 224;
    const height = el?.offsetHeight || 280;
    const left = Math.max(8, Math.min(contextMenu.x, vw - width - 8));
    const top = Math.max(8, Math.min(contextMenu.y, vh - height - 8));
    setMenuPos({ left, top });
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu && !batchMoveOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (contextMenu && contextMenuRef.current && !contextMenuRef.current.contains(target)) {
        setContextMenu(null);
      }
      if (batchMoveOpen && batchMoveRef.current && !batchMoveRef.current.contains(target)) {
        setBatchMoveOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setBatchMoveOpen(false);
      }
    };
    const onResize = () => {
      setContextMenu(null);
      setBatchMoveOpen(false);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [contextMenu, batchMoveOpen]);

  const toggleBatchSelect = (paperId: string, idx: number, shiftKey: boolean) => {
    setBatchSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastBatchIdxRef.current !== null) {
        const start = Math.min(lastBatchIdxRef.current, idx);
        const end = Math.max(lastBatchIdxRef.current, idx);
        for (let i = start; i <= end; i++) {
          if (papers[i]) next.add(papers[i].id);
        }
      } else if (next.has(paperId)) {
        next.delete(paperId);
      } else {
        next.add(paperId);
      }
      return next;
    });
    lastBatchIdxRef.current = idx;
  };

  const allSelected = papers.length > 0 && papers.every((p) => batchSelectedIds.has(p.id));
  const selectedBatchPapers = useMemo(
    () => papers.filter((p) => batchSelectedIds.has(p.id)),
    [papers, batchSelectedIds],
  );

  const folderTree = useMemo(() => buildFolderTree(folders), [folders]);
  const flatFolders = useMemo(() => flattenFolderTree(folderTree), [folderTree]);
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const isFolderDescendantOrSelf = (ancestorId: string, candidateId: string): boolean => {
    let cur: string | null | undefined = candidateId;
    const visited = new Set<string>();
    while (cur && !visited.has(cur)) {
      if (cur === ancestorId) return true;
      visited.add(cur);
      cur = folderById.get(cur)?.parentId;
    }
    return false;
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleStartCreate = (parentId: string | null) => {
    setCreatingParentId(parentId);
    setNewFolderName('');
    if (parentId) {
      setExpandedIds((prev) => new Set(prev).add(parentId));
    }
  };

  const commitCreateFolder = async () => {
    if (submittingCreateRef.current) return;
    const name = newFolderName.trim();
    const targetParent = creatingParentId;
    if (!name || targetParent === undefined) {
      setCreatingParentId(undefined);
      setNewFolderName('');
      return;
    }
    submittingCreateRef.current = true;
    try {
      const ok = await onCreateFolder(name, targetParent);
      if (ok !== false) {
        setCreatingParentId(undefined);
        setNewFolderName('');
      }
    } finally {
      submittingCreateRef.current = false;
    }
  };

  const handleSubmitCreate = (e: React.FormEvent) => {
    e.preventDefault();
    void commitCreateFolder();
  };

  const commitRenameFolder = async (id: string) => {
    if (submittingRenameRef.current) return;
    const name = renameValue.trim();
    if (!name) {
      setRenamingId(null);
      return;
    }
    submittingRenameRef.current = true;
    try {
      const ok = await onRenameFolder(id, name);
      if (ok !== false) {
        setRenamingId(null);
      }
    } finally {
      submittingRenameRef.current = false;
    }
  };

  const handleSubmitRename = (e: React.FormEvent, id: string) => {
    e.preventDefault();
    void commitRenameFolder(id);
  };

  const handleDropOnFolder = async (e: React.DragEvent, targetFolderId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverTarget(null);

    const draggedFolderId = e.dataTransfer.getData('application/x-foxreader-folder-id');
    if (draggedFolderId) {
      setDraggingFolderId(null);
      if (targetFolderId && isFolderDescendantOrSelf(draggedFolderId, targetFolderId)) {
        return;
      }
      if ((folderById.get(draggedFolderId)?.parentId ?? null) === targetFolderId) {
        return;
      }
      await onMoveFolder(draggedFolderId, targetFolderId);
      if (targetFolderId) {
        setExpandedIds((prev) => new Set(prev).add(targetFolderId));
      }
      return;
    }

    const paperId = e.dataTransfer.getData('application/x-foxreader-paper-id');
    if (paperId) {
      await onMovePaperToFolder(paperId, targetFolderId);
      return;
    }
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onImportFiles(Array.from(e.dataTransfer.files), targetFolderId);
    }
  };

  const renderCreateFolderForm = (paddingLeftPx: number, placeholder: string) => (
    <form
      onSubmit={handleSubmitCreate}
      style={{ paddingLeft: `${paddingLeftPx}px` }}
      className="pr-2 py-1 flex items-center gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      <input
        autoFocus
        placeholder={placeholder}
        value={newFolderName}
        onChange={(e) => setNewFolderName(e.target.value)}
        onBlur={() => {
          if (!submittingCreateRef.current) {
            setCreatingParentId(undefined);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setCreatingParentId(undefined);
            return;
          }
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            void commitCreateFolder();
          }
        }}
        className="flex-1 min-w-0 rounded border border-violet-400 bg-white px-2 py-1 text-xs focus:outline-none"
      />
      <button
        type="submit"
        title="确认创建"
        onMouseDown={(e) => e.preventDefault()}
        className="p-1 rounded bg-violet-600 hover:bg-violet-700 text-white shrink-0 transition"
      >
        <Check className="w-3 h-3" />
      </button>
    </form>
  );

  const renderFolderNode = (node: FolderNode, depth: number) => {
    const isExpanded = expandedIds.has(node.id);
    const hasChildren = node.children.length > 0;
    const isSelected = activeView === 'folder' && activeFolderId === node.id;
    const isDragOver = dragOverTarget === node.id;
    const isBeingDragged = draggingFolderId === node.id;
    const count = folderCounts[node.id] ?? 0;

    return (
      <div key={node.id}>
        <div
          draggable={renamingId !== node.id}
          onDragStart={(e) => {
            if (renamingId === node.id) return;
            e.stopPropagation();
            e.dataTransfer.setData('application/x-foxreader-folder-id', node.id);
            e.dataTransfer.effectAllowed = 'move';
            setDraggingFolderId(node.id);
          }}
          onDragEnd={() => {
            setDraggingFolderId(null);
            setDragOverTarget(null);
          }}
          onClick={() => onSelectView('folder', node.id)}
          onDragOver={(e) => {
            if (draggingFolderId && isFolderDescendantOrSelf(draggingFolderId, node.id)) {
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            if (dragOverTarget !== node.id) setDragOverTarget(node.id);
          }}
          onDragLeave={() => {
            if (dragOverTarget === node.id) setDragOverTarget(null);
          }}
          onDrop={(e) => void handleDropOnFolder(e, node.id)}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          className={`group flex items-center gap-1 pr-2.5 py-1 rounded-md text-xs cursor-pointer transition ${
            isBeingDragged ? 'opacity-45 ' : ''
          }${
            isDragOver
              ? 'bg-violet-100 ring-1 ring-violet-400 text-violet-900'
              : isSelected
                ? 'bg-violet-50 text-violet-900 font-medium'
                : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (hasChildren) toggleExpand(node.id);
            }}
            className={`p-0.5 rounded hover:bg-slate-200/60 ${hasChildren ? 'opacity-80' : 'opacity-0 pointer-events-none'}`}
          >
            {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>

          <FolderIcon className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-violet-600' : 'text-slate-400'}`} />

          {renamingId === node.id ? (
            <form
              onSubmit={(e) => handleSubmitRename(e, node.id)}
              className="flex-1 min-w-0 flex items-center gap-1"
              onClick={(e) => e.stopPropagation()}
            >
              <input
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={() => {
                  if (!submittingRenameRef.current) {
                    setRenamingId(null);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setRenamingId(null);
                    return;
                  }
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault();
                    void commitRenameFolder(node.id);
                  }
                }}
                className="flex-1 min-w-0 rounded border border-violet-400 bg-white px-1.5 py-0.5 text-xs focus:outline-none"
              />
              <button
                type="submit"
                title="确认重命名"
                onMouseDown={(e) => e.preventDefault()}
                className="p-0.5 rounded bg-violet-600 hover:bg-violet-700 text-white shrink-0 transition"
              >
                <Check className="w-3 h-3" />
              </button>
            </form>
          ) : (
            <span className="flex-1 truncate">{node.name}</span>
          )}

          <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
            {node.parentId !== null && (
              <button
                type="button"
                title="移到上一级目录"
                onClick={(e) => {
                  e.stopPropagation();
                  const grandParentId = folderById.get(node.parentId!)?.parentId ?? null;
                  void onMoveFolder(node.id, grandParentId);
                }}
                className="p-0.5 rounded hover:bg-slate-200 text-slate-500 hover:text-violet-700"
              >
                <CornerLeftUp className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              title="新建子文件夹"
              onClick={(e) => {
                e.stopPropagation();
                handleStartCreate(node.id);
              }}
              className="p-0.5 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-800"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              type="button"
              title="重命名"
              onClick={(e) => {
                e.stopPropagation();
                setRenamingId(node.id);
                setRenameValue(node.name);
              }}
              className="p-0.5 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-800"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              title="删除文件夹"
              onClick={(e) => {
                e.stopPropagation();
                onRequestDeleteFolder(node);
              }}
              className="p-0.5 rounded hover:bg-red-100 text-slate-500 hover:text-red-600"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>

          <span className="text-[10px] text-slate-400 tabular-nums shrink-0 group-hover:hidden">
            {count}
          </span>
        </div>

        {creatingParentId === node.id &&
          renderCreateFolderForm(24 + (depth + 1) * 14, '子文件夹名称...')}

        {isExpanded && node.children.map((child) => renderFolderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <aside className="w-80 shrink-0 border-r border-slate-200 bg-white flex flex-col h-full select-none">
      {/* Row 1: Primary Import (Left) + Settings (Right) */}
      <div className="h-12 px-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => onPickAndImport(activeView === 'folder' ? activeFolderId : null)}
          title="导入 PDF / Markdown 文档 (Ctrl+O)"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium transition shadow-2xs shrink-0"
        >
          <FileUp className="w-3.5 h-3.5" />
          <span>导入文档</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="应用设置 (Ctrl+,)"
          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition shrink-0"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>

      {/* Row 2: Full-width Global Search */}
      <div className="px-2.5 py-2 border-b border-slate-100 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder="搜索标题、作者、批注或笔记..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50/70 pl-8 pr-7 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-500/25 focus:border-violet-500 transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onChangeSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Views + Folder Tree */}
      <div className="px-2 py-2 border-b border-slate-200 max-h-[38%] overflow-y-auto shrink-0 space-y-0.5">
        <div
          onClick={() => onSelectView('all', null)}
          onDragOver={(e) => {
            if (!draggingFolderId) return;
            e.preventDefault();
            e.stopPropagation();
            if (dragOverTarget !== '__root_folder__') setDragOverTarget('__root_folder__');
          }}
          onDragLeave={() => {
            if (dragOverTarget === '__root_folder__') setDragOverTarget(null);
          }}
          onDrop={(e) => {
            if (!draggingFolderId) return;
            void handleDropOnFolder(e, null);
          }}
          className={`group flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs cursor-pointer transition ${
            dragOverTarget === '__root_folder__'
              ? 'bg-violet-100 ring-1 ring-violet-400 text-violet-900'
              : draggingFolderId
                ? 'bg-violet-50/60 border border-dashed border-violet-300 text-violet-900'
                : activeView === 'all'
                  ? 'bg-violet-50 text-violet-900 font-medium'
                  : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Library className={`w-3.5 h-3.5 shrink-0 ${activeView === 'all' ? 'text-violet-600' : 'text-slate-400'}`} />
          <span className="flex-1 text-left truncate">
            {draggingFolderId ? '拖到此处移至顶层' : '全部论文'}
          </span>
          <button
            type="button"
            title="新建根文件夹"
            onClick={(e) => {
              e.stopPropagation();
              handleStartCreate(null);
            }}
            className="p-0.5 rounded text-slate-400 hover:text-violet-700 hover:bg-slate-200/70 transition shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          <span className="text-[10px] text-slate-400 tabular-nums shrink-0">{totalCount}</span>
        </div>

        <div className="mt-1 pt-1 border-t border-slate-100 space-y-0.5">
          <div
            onClick={() => onSelectView('unclassified', null)}
            onDragOver={(e) => {
              if (draggingFolderId) return;
              e.preventDefault();
              e.stopPropagation();
              if (dragOverTarget !== '__unclassified__') setDragOverTarget('__unclassified__');
            }}
            onDragLeave={() => {
              if (dragOverTarget === '__unclassified__') setDragOverTarget(null);
            }}
            onDrop={(e) => {
              if (draggingFolderId) return;
              void handleDropOnFolder(e, null);
            }}
            className={`flex items-center gap-1 pl-2 pr-2.5 py-1 rounded-md text-xs cursor-pointer transition ${
              dragOverTarget === '__unclassified__'
                ? 'bg-violet-100 ring-1 ring-violet-400 text-violet-900'
                : activeView === 'unclassified'
                  ? 'bg-violet-50 text-violet-900 font-medium'
                  : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span className="p-0.5 opacity-0 pointer-events-none shrink-0">
              <ChevronRight className="w-3 h-3" />
            </span>
            <Inbox
              className={`w-3.5 h-3.5 shrink-0 ${activeView === 'unclassified' ? 'text-violet-600' : 'text-slate-400'}`}
            />
            <span className="flex-1 text-left truncate">未分类</span>
            <span className="text-[10px] text-slate-400 tabular-nums shrink-0">{unclassifiedCount}</span>
          </div>

          {creatingParentId === null && renderCreateFolderForm(8, '输入文件夹名称后回车...')}

          {folderTree.map((node) => renderFolderNode(node, 0))}
        </div>

        {tags.length > 0 && (
          <div className="pt-2.5 px-2 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                <TagIcon className="w-3 h-3" />
                标签筛选
              </span>
              {activeTagId && (
                <button
                  type="button"
                  onClick={() => onSelectTag(null)}
                  className="text-[10px] text-violet-600 hover:underline"
                >
                  清除
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1 pb-1">
              {tags.map((tag) => {
                const isSelected = activeTagId === tag.id;
                const count = tagCounts[tag.id] ?? 0;
                return (
                  <div
                    key={tag.id}
                    className={`group inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] cursor-pointer transition ${
                      isSelected
                        ? 'bg-violet-600 text-white border-violet-600'
                        : `${getTagChipClass(tag.color)} hover:brightness-95`
                    }`}
                    onClick={() => onSelectTag(isSelected ? null : tag.id)}
                  >
                    <span>#{tag.name}</span>
                    <span className={`text-[10px] tabular-nums ${isSelected ? 'text-violet-100' : 'opacity-65'}`}>
                      {count}
                    </span>
                    <button
                      type="button"
                      title="删除标签"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteTag(tag);
                      }}
                      className="hidden group-hover:inline-flex items-center justify-center rounded-full hover:bg-black/15 p-0.5"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Status Filter & Batch Toggle */}
      <div className="px-2.5 py-2 border-b border-slate-100 flex items-center gap-1 shrink-0">
        {(['all', 'unread', 'reading', 'read'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => onChangeStatusFilter(st)}
            className={`flex-1 py-1 rounded text-[11px] font-medium transition ${
              statusFilter === st
                ? 'bg-slate-800 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {st === 'all' ? '全部' : STATUS_LABEL[st]}
          </button>
        ))}
        {papers.length > 0 && (
          <button
            type="button"
            title={batchMode ? '退出批量管理' : '批量选择论文（移动到文件夹 / 导出 BibTeX / 删除）'}
            onClick={() => {
              setContextMenu(null);
              if (batchMode) exitBatchMode();
              else setBatchMode(true);
            }}
            className={`px-2 py-1 rounded text-[11px] font-medium transition shrink-0 ${
              batchMode
                ? 'bg-violet-600 text-white'
                : 'text-slate-500 hover:text-violet-700 hover:bg-violet-50'
            }`}
          >
            批量
          </button>
        )}
      </div>

      {/* Batch Action Bar */}
      {batchMode && papers.length > 0 && (
        <div className="px-2.5 py-1.5 border-b border-violet-200 bg-violet-50/80 flex flex-wrap items-center justify-between gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (allSelected) {
                setBatchSelectedIds(new Set());
              } else {
                setBatchSelectedIds(new Set(papers.map((p) => p.id)));
              }
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-900 hover:text-violet-700"
          >
            {allSelected ? (
              <CheckSquare className="w-3.5 h-3.5 text-violet-600" />
            ) : (
              <Square className="w-3.5 h-3.5 text-violet-500" />
            )}
            <span>全选 ({selectedBatchPapers.length}/{papers.length})</span>
          </button>
          <div className="flex flex-wrap items-center gap-1">
            <div ref={batchMoveRef} className="relative">
              <button
                type="button"
                disabled={selectedBatchPapers.length === 0}
                onClick={() => setBatchMoveOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-violet-300 bg-white hover:bg-violet-50 disabled:opacity-40 text-violet-800 text-[11px] font-medium transition"
              >
                <FolderInput className="w-3 h-3" />
                移动
              </button>
              {batchMoveOpen && (
                <div className="absolute left-0 top-full mt-1 w-48 rounded-lg border border-slate-200 bg-white shadow-lg py-1 z-50">
                  <div className="px-2.5 py-1 text-[10px] font-medium text-slate-400 border-b border-slate-100">
                    将 {selectedBatchPapers.length} 篇移至：
                  </div>
                  <div className="max-h-56 overflow-y-auto py-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setBatchMoveOpen(false);
                        void onMovePapersToFolder(
                          selectedBatchPapers.map((p) => p.id),
                          null,
                          exitBatchMode,
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-left text-xs text-slate-700 hover:bg-violet-50 hover:text-violet-800 flex items-center gap-1.5 transition"
                    >
                      <Inbox className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">未分类</span>
                    </button>
                    {flatFolders.map(({ folder, depth }) => (
                      <button
                        key={folder.id}
                        type="button"
                        style={{ paddingLeft: `${10 + Math.min(depth, 4) * 12}px` }}
                        onClick={() => {
                          setBatchMoveOpen(false);
                          void onMovePapersToFolder(
                            selectedBatchPapers.map((p) => p.id),
                            folder.id,
                            exitBatchMode,
                          );
                        }}
                        className="w-full pr-2.5 py-1.5 text-left text-xs text-slate-700 hover:bg-violet-50 hover:text-violet-800 flex items-center gap-1.5 transition"
                      >
                        <FolderIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{folder.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={selectedBatchPapers.length === 0}
              onClick={() => onExportBatchBibtex(selectedBatchPapers, exitBatchMode)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white text-[11px] font-medium transition"
            >
              <Download className="w-3 h-3" />
              导出 .bib
            </button>
            <button
              type="button"
              disabled={selectedBatchPapers.length === 0}
              onClick={() => onRequestBatchDeletePapers(selectedBatchPapers, exitBatchMode)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white text-[11px] font-medium transition"
            >
              <Trash2 className="w-3 h-3" />
              删除 ({selectedBatchPapers.length})
            </button>
            <button
              type="button"
              onClick={exitBatchMode}
              className="px-2 py-1 rounded text-[11px] font-medium text-slate-600 hover:bg-white transition"
            >
              完成
            </button>
          </div>
        </div>
      )}

      {/* Paper List */}
      <div
        onScroll={() => {
          if (contextMenu) setContextMenu(null);
        }}
        className="flex-1 overflow-y-auto p-2 space-y-1"
      >
        {papers.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 text-slate-400">
            <p className="text-xs leading-relaxed">
              {searchQuery
                ? '未找到匹配的论文。'
                : '当前列表暂无论文，可点击左上角「导入」或直接将 PDF / Markdown 文件拖入窗口。'}
            </p>
          </div>
        ) : (
          papers.map((paper, idx) => {
            const isSelected = paper.id === selectedPaperId;
            const isChecked = batchSelectedIds.has(paper.id);
            return (
              <div
                key={paper.id}
                draggable={!batchMode}
                onDragStart={(e) => {
                  if (batchMode) return;
                  e.dataTransfer.setData('application/x-foxreader-paper-id', paper.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onContextMenu={(e) => {
                  if (batchMode) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({ paper, x: e.clientX, y: e.clientY });
                }}
                onClick={(e) => {
                  if (batchMode) {
                    toggleBatchSelect(paper.id, idx, e.shiftKey);
                  } else {
                    onSelectPaper(paper.id);
                  }
                }}
                className={`group rounded-lg border px-2.5 py-2 cursor-pointer transition ${
                  batchMode
                    ? isChecked
                      ? 'border-violet-300 bg-violet-50/70'
                      : 'border-transparent hover:border-slate-200 hover:bg-slate-50'
                    : isSelected
                      ? 'border-violet-300 bg-violet-50/70 shadow-2xs'
                      : 'border-transparent hover:border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    {batchMode && (
                      <span className="mt-0.5 shrink-0">
                        {isChecked ? (
                          <CheckSquare className="w-3.5 h-3.5 text-violet-600" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </span>
                    )}
                    <h4
                      className={`text-xs leading-snug line-clamp-2 ${
                        isSelected && !batchMode ? 'font-semibold text-slate-900' : 'font-medium text-slate-800'
                      }`}
                      title={paper.title}
                    >
                      {paper.title}
                    </h4>
                  </div>
                  {!batchMode && (
                    <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        title="移动到文件夹"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setContextMenu({ paper, x: rect.left, y: rect.bottom + 4 });
                        }}
                        className="p-1 rounded hover:bg-slate-200/80 text-slate-500 hover:text-violet-700"
                      >
                        <FolderInput className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="复制 BibTeX 引用"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCopyPaperBibtex(paper);
                        }}
                        className="p-1 rounded hover:bg-slate-200/80 text-slate-500 hover:text-violet-700"
                      >
                        <Quote className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="编辑元数据"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditPaper(paper);
                        }}
                        className="p-1 rounded hover:bg-slate-200/80 text-slate-500 hover:text-slate-800"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title="删除论文"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRequestDeletePaper(paper);
                        }}
                        className="p-1 rounded hover:bg-red-100 text-slate-500 hover:text-red-600"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="truncate">
                    {paper.authors || paper.fileName}
                    {paper.year ? ` · ${paper.year}` : ''}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {paper.fileType === 'md' && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        MD
                      </span>
                    )}
                    {paper.pageCount > 0 && (
                      <span className="text-[10px] text-slate-400 tabular-nums">{paper.pageCount}p</span>
                    )}
                    <button
                      type="button"
                      disabled={batchMode}
                      title="点击切换阅读状态"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onChangePaperStatus(paper.id, NEXT_STATUS[paper.status]);
                      }}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition disabled:pointer-events-none ${STATUS_BADGE[paper.status]}`}
                    >
                      {STATUS_LABEL[paper.status]}
                    </button>
                  </div>
                </div>

                {paper.tags.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {paper.tags.map((tag) => (
                      <span
                        key={tag.id}
                        className={`inline-flex items-center rounded border px-1.5 py-0 text-[10px] ${getTagChipClass(tag.color)}`}
                      >
                        #{tag.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Paper Context Menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          role="menu"
          style={{ left: `${menuPos.left}px`, top: `${menuPos.top}px` }}
          className="fixed z-50 w-56 rounded-xl border border-slate-200 bg-white shadow-xl py-1.5 text-xs select-none"
        >
          <div className="px-3 py-1 text-[11px] font-semibold text-slate-700 truncate border-b border-slate-100">
            {contextMenu.paper.title}
          </div>
          <div className="px-3 pt-1.5 pb-0.5 text-[10px] font-medium text-slate-400">
            移动到文件夹
          </div>
          <div className="max-h-52 overflow-y-auto py-0.5">
            {(() => {
              const currentFolderId = contextMenu.paper.folderId;
              return (
                <>
                  <button
                    type="button"
                    disabled={currentFolderId === null}
                    onClick={() => {
                      const targetPaper = contextMenu.paper;
                      setContextMenu(null);
                      void onMovePaperToFolder(targetPaper.id, null);
                    }}
                    className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 transition ${
                      currentFolderId === null
                        ? 'text-violet-700 bg-violet-50/70 font-medium cursor-default'
                        : 'text-slate-700 hover:bg-violet-50 hover:text-violet-800'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <Inbox className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">未分类</span>
                    </span>
                    {currentFolderId === null && <Check className="w-3.5 h-3.5 text-violet-600 shrink-0" />}
                  </button>
                  {flatFolders.map(({ folder, depth }) => {
                    const isCurrent = currentFolderId === folder.id;
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        disabled={isCurrent}
                        style={{ paddingLeft: `${12 + Math.min(depth, 4) * 12}px` }}
                        onClick={() => {
                          const targetPaper = contextMenu.paper;
                          setContextMenu(null);
                          void onMovePaperToFolder(targetPaper.id, folder.id);
                        }}
                        className={`w-full pr-3 py-1.5 text-left flex items-center justify-between gap-2 transition ${
                          isCurrent
                            ? 'text-violet-700 bg-violet-50/70 font-medium cursor-default'
                            : 'text-slate-700 hover:bg-violet-50 hover:text-violet-800'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <FolderIcon className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                          <span className="truncate">{folder.name}</span>
                        </span>
                        {isCurrent && <Check className="w-3.5 h-3.5 text-violet-600 shrink-0" />}
                      </button>
                    );
                  })}
                </>
              );
            })()}
          </div>
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={() => {
              const targetPaper = contextMenu.paper;
              setContextMenu(null);
              onEditPaper(targetPaper);
            }}
            className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 transition"
          >
            <Pencil className="w-3.5 h-3.5 text-slate-400" />
            <span>编辑元数据与标签</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const targetPaper = contextMenu.paper;
              setContextMenu(null);
              onCopyPaperBibtex(targetPaper);
            }}
            className="w-full px-3 py-1.5 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 transition"
          >
            <Quote className="w-3.5 h-3.5 text-slate-400" />
            <span>复制 BibTeX 引用</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const targetPaper = contextMenu.paper;
              setContextMenu(null);
              onRequestDeletePaper(targetPaper);
            }}
            className="w-full px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>删除论文</span>
          </button>
        </div>
      )}
    </aside>
  );
}
