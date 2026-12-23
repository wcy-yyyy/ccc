from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import SessionLocal, get_db
from app.models import Chat, User, utcnow
from app.schemas import ChatCreate, ChatDetail, ChatOut, ChatUpdate
from app.security import get_current_user

router = APIRouter(prefix="/api/chats", tags=["chats"])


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
