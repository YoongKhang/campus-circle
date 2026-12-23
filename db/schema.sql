-- Campus Circle database schema (MySQL 8.4 LTS / Amazon RDS for MySQL 8.4)
-- Matches Section 6 of the Architecture and Design Document (Group 8).
--
-- Safe to run more than once: every statement uses IF NOT EXISTS.
-- Run it with:  npm run db:migrate
--
-- Images are NOT stored here. S3 holds the files; these tables hold only the
-- S3 object key (avatar_key, image_key).
-- Foreign keys use ON DELETE CASCADE, so deleting a user or a post also removes
-- the comments, likes, follows and notifications that point to it.

-- 1. users -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  user_id        INT UNSIGNED     NOT NULL AUTO_INCREMENT,
  username       VARCHAR(30)      NOT NULL,
  email          VARCHAR(255)     NOT NULL,
  password_hash  CHAR(60)         NOT NULL,             -- bcrypt hash, never the password
  bio            VARCHAR(280)     NULL,
  avatar_key     VARCHAR(255)     NULL,                 -- e.g. avatars/12/<uuid>.jpg
  role           ENUM('user', 'admin') NOT NULL DEFAULT 'user',
  created_at     DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_users_username (username),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. posts -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS posts (
  post_id     INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED  NOT NULL,
  content     VARCHAR(1000) NOT NULL,
  image_key   VARCHAR(255)  NULL,                       -- S3 key of the attached image, if any
  is_flagged  TINYINT(1)    NOT NULL DEFAULT 0,         -- 1 = contains a restricted word
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (post_id),
  KEY idx_posts_user_created (user_id, created_at),     -- profile page: one user's newest posts (the feed uses the primary key)
  CONSTRAINT fk_posts_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. comments ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS comments (
  comment_id  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  post_id     INT UNSIGNED NOT NULL,
  user_id     INT UNSIGNED NOT NULL,
  content     VARCHAR(500) NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (comment_id),
  KEY idx_comments_post (post_id),                      -- comments under one post
  CONSTRAINT fk_comments_post FOREIGN KEY (post_id)
    REFERENCES posts (post_id) ON DELETE CASCADE,
  CONSTRAINT fk_comments_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. likes -------------------------------------------------------------------
-- The composite primary key stops a user liking the same post twice.
CREATE TABLE IF NOT EXISTS likes (
  user_id     INT UNSIGNED NOT NULL,
  post_id     INT UNSIGNED NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, post_id),
  KEY idx_likes_post (post_id),                         -- like count per post
  CONSTRAINT fk_likes_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE CASCADE,
  CONSTRAINT fk_likes_post FOREIGN KEY (post_id)
    REFERENCES posts (post_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. follows -----------------------------------------------------------------
-- A user-to-user many-to-many relationship. The app stops users following
-- themselves (MySQL does not allow a CHECK constraint on columns that have
-- ON DELETE CASCADE foreign keys).
CREATE TABLE IF NOT EXISTS follows (
  follower_id   INT UNSIGNED NOT NULL,                  -- the user who clicks Follow
  following_id  INT UNSIGNED NOT NULL,                  -- the user being followed
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (follower_id, following_id),
  KEY idx_follows_following (following_id),             -- "who follows me"
  CONSTRAINT fk_follows_follower FOREIGN KEY (follower_id)
    REFERENCES users (user_id) ON DELETE CASCADE,
  CONSTRAINT fk_follows_following FOREIGN KEY (following_id)
    REFERENCES users (user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. notifications -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  notification_id  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id          INT UNSIGNED NOT NULL,               -- who receives it
  actor_id         INT UNSIGNED NOT NULL,               -- who did the action
  type             ENUM('like', 'comment', 'follow') NOT NULL,
  post_id          INT UNSIGNED NULL,                   -- empty for follow notifications
  is_read          TINYINT(1)   NOT NULL DEFAULT 0,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (notification_id),
  KEY idx_notifications_user_read (user_id, is_read),   -- unread count
  CONSTRAINT fk_notifications_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE CASCADE,
  CONSTRAINT fk_notifications_actor FOREIGN KEY (actor_id)
    REFERENCES users (user_id) ON DELETE CASCADE,
  CONSTRAINT fk_notifications_post FOREIGN KEY (post_id)
    REFERENCES posts (post_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. sessions ----------------------------------------------------------------
-- Login sessions shared by every instance behind the load balancer, so a user
-- stays logged in when the ALB sends them to another instance. The layout is
-- the one the express-mysql-session package expects.
CREATE TABLE IF NOT EXISTS sessions (
  session_id  VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  expires     INT UNSIGNED NOT NULL,                    -- Unix time in seconds
  data        MEDIUMTEXT   COLLATE utf8mb4_bin,
  PRIMARY KEY (session_id),
  KEY idx_sessions_expires (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
