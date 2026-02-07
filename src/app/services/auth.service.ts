import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { map, Observable, tap } from 'rxjs';

export interface LoginResponse {
  token: string;
  user: { username: string };
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly apiBase = 'http://192.168.31.164:3001/api';

  constructor(private http: HttpClient) {}

  login(username: string, password: string): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(`${this.apiBase}/login`, { username, password })
      .pipe(
        tap((response) => {
          localStorage.setItem('chat_token', response.token);
          localStorage.setItem('chat_user', response.user.username);
        })
      );
  }

  register(username: string, password: string): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(`${this.apiBase}/register`, { username, password })
      .pipe(
        tap((response) => {
          localStorage.setItem('chat_token', response.token);
          localStorage.setItem('chat_user', response.user.username);
        })
      );
  }

  get token(): string | null {
    return localStorage.getItem('chat_token');
  }

  get username(): string | null {
    return localStorage.getItem('chat_user');
  }

  get isAuthenticated(): boolean {
    return !!this.token;
  }

  logout(): void {
    localStorage.removeItem('chat_token');
    localStorage.removeItem('chat_user');
  }
}
