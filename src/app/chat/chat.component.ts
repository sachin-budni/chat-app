import { Component, inject, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import Peer, { MediaConnection } from 'peerjs';
import { AuthService } from '../services/auth.service';
import {
  ChatGroup,
  ChatMessage,
  ChatService,
  ChatUser,
  JoinRoomPayload
} from '../services/chat.service';

@Component({
  selector: 'app-chat',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './chat.component.html',
  styleUrl: './chat.component.css'
})
export class ChatComponent implements OnInit, OnDestroy {
  messages: ChatMessage[] = [];
  private subscription?: Subscription;
  username = '';
  usernameKey = '';
  groups: ChatGroup[] = [];
  users: ChatUser[] = [];
  activeRoom: JoinRoomPayload | null = null;
  activeRoomName = '';
  activeRoomId = '';
  notifications: { id: string; text: string }[] = [];
  private lastMessageCount = 0;
  private peer?: Peer;
  private currentCall?: MediaConnection;
  localStream?: MediaStream;
  remoteStream?: MediaStream;
  isCalling = false;
  activePeerId = '';
  fb = inject(FormBuilder);
  form = this.fb.group({
    message: ['', [Validators.required, Validators.maxLength(500)]]
  });
  groupForm = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(3)]]
  });

  constructor(
    private auth: AuthService,
    private chat: ChatService,
    private router: Router
  ) {}

  ngOnInit(): void {
    const token = this.auth.token;
    const username = this.auth.username;
    if (!token || !username) {
      this.router.navigate(['/login']);
      return;
    }

    this.username = username;
    this.usernameKey = username.toLowerCase();
    this.chat.connect(token);
    this.subscription = this.chat.messages$.subscribe((messages) => {
      if (messages.length > this.lastMessageCount) {
        const latest = messages[messages.length - 1];
        if (latest && latest.user !== this.username) {
          this.pushNotification(`${latest.user}: ${latest.text}`);
          this.maybeBrowserNotify(latest);
        }
        this.lastMessageCount = messages.length;
      } else {
        this.lastMessageCount = messages.length;
      }
      this.messages = messages;
      setTimeout(() => this.scrollToBottom(), 0);
    });

    this.chat.getGroups().subscribe((groups) => {
      this.groups = groups;
    });
    this.chat.getUsers().subscribe((users) => {
      this.users = users.filter((user) => user.username !== this.username);
    });
    this.selectGroup({ id: 'global', name: 'Global Lounge' });

    this.setupPeer();
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
    this.chat.disconnect();
    this.endCall();
    this.peer?.destroy();
  }

  send(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const text = this.form.value.message?.trim() ?? '';
    if (!text) {
      return;
    }

    if (!this.activeRoom) {
      return;
    }

    this.chat.sendMessage(text, this.activeRoom);
    this.form.reset();
  }

  selectGroup(group: ChatGroup): void {
    this.activeRoom = { type: 'group', groupId: group.id };
    this.activeRoomName = group.name;
    this.activeRoomId = this.chat.getGroupRoomId(group.id);
    this.messages = [];
    this.lastMessageCount = 0;
    this.chat.joinRoom(this.activeRoom);
    this.chat.getRoomHistory(this.activeRoomId).subscribe((messages) => {
      this.chat.setRoomHistory(this.activeRoomId, messages);
      this.messages = messages;
      this.lastMessageCount = messages.length;
      setTimeout(() => this.scrollToBottom(), 0);
    });
  }

  selectUser(user: ChatUser): void {
    this.activeRoom = { type: 'dm', target: user.username };
    this.activeRoomName = user.username;
    this.activeRoomId = this.chat.getDmRoomId(this.username, user.username);
    this.activePeerId = user.username.toLowerCase();
    this.messages = [];
    this.lastMessageCount = 0;
    this.chat.joinRoom(this.activeRoom);
    this.chat.getRoomHistory(this.activeRoomId).subscribe((messages) => {
      this.chat.setRoomHistory(this.activeRoomId, messages);
      this.messages = messages;
      this.lastMessageCount = messages.length;
      setTimeout(() => this.scrollToBottom(), 0);
    });
  }

  createGroup(): void {
    if (this.groupForm.invalid) {
      this.groupForm.markAllAsTouched();
      return;
    }
    const name = this.groupForm.value.name?.trim() ?? '';
    if (!name) {
      return;
    }
    this.chat.createGroup(name).subscribe((group) => {
      this.groups = [...this.groups, group];
      this.groupForm.reset();
      this.selectGroup(group);
    });
  }

  logout(): void {
    this.chat.disconnect();
    this.auth.logout();
    this.router.navigate(['/login']);
  }

  async startCall(): Promise<void> {
    if (!this.activePeerId || this.isCalling) {
      return;
    }
    if (!this.peer) {
      this.setupPeer();
    }
    await this.prepareLocalStream();
    if (!this.localStream || !this.peer) {
      return;
    }
    this.isCalling = true;
    this.currentCall = this.peer.call(this.activePeerId, this.localStream);
    this.bindCallEvents(this.currentCall);
  }

  endCall(): void {
    this.currentCall?.close();
    this.currentCall = undefined;
    this.isCalling = false;
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = undefined;
    }
    this.remoteStream = undefined;
  }

  private setupPeer(): void {
    if (this.peer) {
      return;
    }
    this.peer = new Peer(this.usernameKey, {
      host: 'localhost',
      port: 3001,
      path: '/peerjs'
    });

    this.peer.on('call', async (call) => {
      await this.prepareLocalStream();
      if (!this.localStream) {
        return;
      }
      this.isCalling = true;
      this.currentCall = call;
      call.answer(this.localStream);
      this.bindCallEvents(call);
    });
  }

  private bindCallEvents(call: MediaConnection): void {
    call.on('stream', (stream) => {
      this.remoteStream = stream;
    });
    call.on('close', () => {
      this.endCall();
    });
    call.on('error', () => {
      this.endCall();
    });
  }

  private async prepareLocalStream(): Promise<void> {
    if (this.localStream) {
      return;
    }
    if (!('mediaDevices' in navigator)) {
      this.pushNotification('Camera/mic not available. Use HTTPS or localhost.');
      return;
    }
    if (window.isSecureContext === false) {
      this.pushNotification('Video calls require HTTPS (or localhost).');
      return;
    }
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true
      });
    } catch (err) {
      this.pushNotification('Unable to access camera or microphone.');
    }
  }

  get localVideoSrc(): MediaStream | null {
    return this.localStream ?? null;
  }

  get remoteVideoSrc(): MediaStream | null {
    return this.remoteStream ?? null;
  }

  dismissNotification(id: string): void {
    this.notifications = this.notifications.filter((note) => note.id !== id);
  }

  private pushNotification(text: string): void {
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    this.notifications = [{ id, text }, ...this.notifications].slice(0, 3);
    setTimeout(() => this.dismissNotification(id), 3500);
  }

  private maybeBrowserNotify(message: ChatMessage): void {
    if (!('Notification' in window)) {
      return;
    }
    if (document.hasFocus()) {
      return;
    }
    if (Notification.permission === 'default') {
      Notification.requestPermission().catch(() => undefined);
      return;
    }
    if (Notification.permission === 'granted') {
      new Notification(`New message from ${message.user}`, {
        body: message.text
      });
    }
  }

  private scrollToBottom(): void {
    const list = document.querySelector('.messages');
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }
}
