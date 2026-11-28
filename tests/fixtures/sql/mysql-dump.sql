-- MySQL dump 10.13  Distrib 8.0.33, for Linux (x86_64)
--
-- Host: localhost    Database: shop
-- ------------------------------------------------------
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Table structure for table `items`
--

DROP TABLE IF EXISTS `items`;
CREATE TABLE `items` (
  `id` int(11) unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '商品名, カンマあり',
  `price` decimal(10,2) NOT NULL DEFAULT '0.00',
  `qty` int(11) NOT NULL DEFAULT '0',
  `kind` enum('part','tool') DEFAULT 'part',
  PRIMARY KEY (`id`),
  KEY `idx_name` (`name`)
) ENGINE=InnoDB AUTO_INCREMENT=6 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

LOCK TABLES `items` WRITE;
/*!40000 ALTER TABLE `items` DISABLE KEYS */;
INSERT INTO `items` VALUES (1,'ボルト M6',12.50,100,'part'),(2,'O\'Brien\'s tool',1200.00,9,'tool'),(3,'改行\nあり\\パス',3.00,10,'part'),(4,NULL,0.00,2,'part'),(5,'ナット',0.50,1000,'part');
/*!40000 ALTER TABLE `items` ENABLE KEYS */;
UNLOCK TABLES;

/*!50001 CREATE ALGORITHM=UNDEFINED DEFINER=`root`@`localhost` SQL SECURITY DEFINER VIEW `cheap` AS select `items`.`id` AS `id` from `items` where (`items`.`price` < 10) */;

DELIMITER ;;
CREATE DEFINER=`root`@`localhost` PROCEDURE `restock`(IN n INT) BEGIN UPDATE items SET qty = qty + n; END ;;
DELIMITER ;
