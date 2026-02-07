import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { io, Socket } from 'socket.io-client';
import { BehaviorSubject, Observable } from 'rxjs';

export interface ChatMessage {
  id: string;
  roomId: string;
  roomType: 'group' | 'dm';
  groupId?: string;
  to?: string;
  user: string;
  text: string;
  timestamp: number;
}

export interface ChatGroup {
  id: string | number;
  name: string;
}

export interface ChatUser {
  id: string | number;
  username: string;
}

export type JoinRoomPayload =
  | { type: 'group'; groupId: string | number }
  | { type: 'dm'; target: string };

@Injectable({ providedIn: 'root' })
export class ChatService {
  private readonly socketUrl = 'http://192.168.31.164:3001';
  private readonly apiBase = 'http://192.168.31.164:3001/api';
  private socket: Socket | null = null;
  private messagesSubject = new BehaviorSubject<ChatMessage[]>([]);
  private currentRoomId = '';

  messages$: Observable<ChatMessage[]> = this.messagesSubject.asObservable();

  constructor(private http: HttpClient) {}

  getGroupRoomId(groupId: string | number): string {
    return `group:${String(groupId)}`;
  }

  getDmRoomId(userA: string, userB: string): string {
    const keyA = userA.trim().toLowerCase();
    const keyB = userB.trim().toLowerCase();
    const pair = [keyA, keyB].sort((a, b) => a.localeCompare(b));
    return `dm:${pair[0]}:${pair[1]}`;
  }

  getRoomHistory(roomId: string): Observable<ChatMessage[]> {
    return new Observable<ChatMessage[]>((observer) => {
      this.http
        .get<ChatMessage[]>(`${this.apiBase}/messages`, {
          params: { roomId }
        })
        .subscribe({
          next: (messages) => {
            const sorted = [...messages].sort((a, b) => a.timestamp - b.timestamp);
            observer.next(sorted.slice(-50));
            observer.complete();
          },
          error: (err) => observer.error(err)
        });
    });
  }

  getGroups(): Observable<ChatGroup[]> {
    return this.http.get<ChatGroup[]>(`${this.apiBase}/groups`);
  }

  getUsers(): Observable<ChatUser[]> {
    return this.http.get<ChatUser[]>(`${this.apiBase}/users`);
  }

  createGroup(name: string): Observable<ChatGroup> {
    return this.http.post<ChatGroup>(`${this.apiBase}/groups`, {
      id: name.toLowerCase().replace(/\s+/g, '-').slice(0, 24),
      name
    });
  }

  connect(token: string): void {
    if (this.socket) {
      return;
    }

    this.socket = io(this.socketUrl, {
      auth: { token }
    });

    this.socket.on('history', (payload: { roomId: string; messages: ChatMessage[] }) => {
      const current = this.messagesSubject.getValue();
      if (this.currentRoomId === payload.roomId && current.length > payload.messages.length) {
        return;
      }
      this.currentRoomId = payload.roomId;
      this.messagesSubject.next(payload.messages);
    });

    this.socket.on('message', (message: ChatMessage) => {
      if (message.roomId !== this.currentRoomId) {
        return;
      }
      const current = this.messagesSubject.getValue();
      this.messagesSubject.next([...current, message]);
    });

    this.socket.on('directMessage', (_message: ChatMessage) => {
      // Reserved for future notification handling; avoid double-appending.
    });
  }

  setRoomHistory(roomId: string, messages: ChatMessage[]): void {
    this.currentRoomId = roomId;
    this.messagesSubject.next(messages);
  }

  joinRoom(payload: JoinRoomPayload): void {
    if (!this.socket) {
      return;
    }
    this.socket.emit('joinRoom', payload, (room: { roomId: string } | undefined) => {
      if (room?.roomId) {
        this.currentRoomId = room.roomId;
        this.messagesSubject.next([]);
      }
    });
  }

  sendMessage(text: string, room: JoinRoomPayload): void {
    if (!this.socket) {
      return;
    }
    if (room.type === 'group') {
      this.socket.emit('message', { text, roomType: 'group', groupId: room.groupId });
      return;
    }
    this.socket.emit('message', { text, roomType: 'dm', target: room.target });
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
      this.messagesSubject.next([]);
      this.currentRoomId = '';
    }
  }
}
