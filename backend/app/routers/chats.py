import json

import anyio
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import SessionLocal, get_db
from app.models import Chat, Message, User, utcnow
from app.schemas import (
    ChatCreate,
    ChatDetail,
    ChatOut,
    ChatUpdate,
    SendMessageRequest,
)
from app.security import get_current_user
from app.services import deepseek

router = APIRouter(prefix="/api/chats", tags=["chats"])


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def get_owned_chat(chat_id: int, user: User, db: Session) -> Chat:
    chat = db.scalar(select(Chat).where(Chat.id == chat_id, Chat.user_id == user.id))
    if chat is None:
        raise HTTPException(status_code=404, detail="会话不存在")
    return chat


@router.get("", response_model=list[ChatOut])
def list_chats(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return db.scalars(
        select(Chat).where(Chat.user_id == user.id).order_by(Chat.updated_at.desc(), Chat.id.desc())
    ).all()


@router.post("", response_model=ChatOut, status_code=201)
def create_chat(
    body: ChatCreate | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    title = (body.title.strip() if body and body.title else "") or "新对话"
    chat = Chat(user_id=user.id, title=title[:100])
    db.add(chat)
    db.commit()
    db.refresh(chat)
    return chat


@router.get("/{chat_id}", response_model=ChatDetail)
def get_chat(chat_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return get_owned_chat(chat_id, user, db)


@router.patch("/{chat_id}", response_model=ChatOut)
def rename_chat(
    chat_id: int,
    body: ChatUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    chat = get_owned_chat(chat_id, user, db)
    chat.title = body.title.strip()[:100] or chat.title
    chat.updated_at = utcnow()
    db.commit()
    db.refresh(chat)
    return chat


@router.delete("/{chat_id}", status_code=204)
def delete_chat(chat_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat = get_owned_chat(chat_id, user, db)
    db.delete(chat)
    db.commit()
    return Response(status_code=204)


def _persist_assistant(chat_id: int, content: str, reasoning: str, model: str) -> int | None:
    """同步写入助手消息（不包含 await，取消/断开时也能可靠执行）。"""
    with SessionLocal() as session:
        row = session.get(Chat, chat_id)
        if row is None:
            return None
        row.updated_at = utcnow()
        message_id = None
        if content or reasoning:
            msg = Message(
                chat_id=chat_id,
                role="assistant",
                content=content,
                reasoning_content=reasoning or None,
                model=model,
            )
            session.add(msg)
            session.commit()
            session.refresh(msg)
            message_id = msg.id
        else:
            session.commit()
        return message_id


@router.post("/{chat_id}/messages")
async def send_message(
    chat_id: int,
    body: SendMessageRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    chat = get_owned_chat(chat_id, user, db)
    history = [(m.role, m.content) for m in chat.messages]
    is_first_user = not any(m.role == "user" for m in chat.messages)
    messages = [
        {"role": "system", "content": deepseek.current_date_prompt()},
        *deepseek.build_messages(history, body.content),
    ]

    try:
        stream = await deepseek.open_stream(messages, body.model, body.thinking)
    except deepseek.DeepSeekError as exc:
        raise HTTPException(status_code=502, detail=str(exc) or "DeepSeek 服务调用失败，请稍后重试")

    db.add(Message(chat_id=chat.id, role="user", content=body.content))
    if chat.title == "新对话" and is_first_user:
        chat.title = body.content.strip()[:20] or "新对话"
    chat.updated_at = utcnow()
    db.commit()
    chat_title = chat.title
    target_chat_id = chat.id

    async def event_stream():
        content_parts: list[str] = []
        reasoning_parts: list[str] = []
        usage = None
        error_message = None
        disconnected = False
        message_id: int | None = None
        try:
            async for delta in stream:
                if await request.is_disconnected():
                    disconnected = True
                    break
                if delta.usage is not None:
                    usage = delta.usage
                if delta.reasoning_content:
                    reasoning_parts.append(delta.reasoning_content)
                    yield _sse("reasoning", {"content": delta.reasoning_content})
                if delta.content:
                    content_parts.append(delta.content)
                    yield _sse("delta", {"content": delta.content})
        except deepseek.DeepSeekError as exc:
            error_message = str(exc) or "DeepSeek 服务异常"
        except Exception:
            error_message = "上游连接中断"
        finally:
            # 无论正常结束、上游异常还是客户端断开导致 CancelledError，
            # 都先把已生成内容同步落库，再做异步的上游关闭。
            message_id = _persist_assistant(
                target_chat_id,
                "".join(content_parts),
                "".join(reasoning_parts),
                body.model,
            )
            aclose = getattr(stream, "aclose", None)
            if aclose is not None:
                try:
                    with anyio.CancelScope(shield=True):
                        await aclose()
                except BaseException:
                    pass

        if error_message is not None:
            yield _sse("error", {"message": error_message})
        elif message_id is not None and not disconnected:
            yield _sse(
                "done",
                {
                    "message_id": message_id,
                    "chat_id": target_chat_id,
                    "title": chat_title,
                    "usage": usage,
                },
            )

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
