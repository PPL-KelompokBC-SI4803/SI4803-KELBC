import static com.kms.katalon.core.checkpoint.CheckpointFactory.findCheckpoint
import static com.kms.katalon.core.testcase.TestCaseFactory.findTestCase
import static com.kms.katalon.core.testdata.TestDataFactory.findTestData
import static com.kms.katalon.core.testobject.ObjectRepository.findTestObject
import static com.kms.katalon.core.testobject.ObjectRepository.findWindowsObject
import com.kms.katalon.core.checkpoint.Checkpoint as Checkpoint
import com.kms.katalon.core.cucumber.keyword.CucumberBuiltinKeywords as CucumberKW
import com.kms.katalon.core.mobile.keyword.MobileBuiltInKeywords as Mobile
import com.kms.katalon.core.model.FailureHandling as FailureHandling
import com.kms.katalon.core.testcase.TestCase as TestCase
import com.kms.katalon.core.testdata.TestData as TestData
import com.kms.katalon.core.testng.keyword.TestNGBuiltinKeywords as TestNGKW
import com.kms.katalon.core.testobject.TestObject as TestObject
import com.kms.katalon.core.webservice.keyword.WSBuiltInKeywords as WS
import com.kms.katalon.core.webui.keyword.WebUiBuiltInKeywords as WebUI
import com.kms.katalon.core.windows.keyword.WindowsBuiltinKeywords as Windows
import internal.GlobalVariable as GlobalVariable

WebUI.comment('=== TC06: Pelacakan Posisi GPS Live Armada Logistik pada Peta (PBI 14 Aron) ===')
WebUI.openBrowser('')
WebUI.maximizeWindow()
WebUI.navigateToUrl(GlobalVariable.BASE_URL)

WebUI.comment('Step 1: Login sebagai Pengelola Gudang Farmasi')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Login/btn_DemoRole_Gudang'), GlobalVariable.TIMEOUT)
WebUI.click(findTestObject('Object Repository/Page_Login/btn_DemoRole_Gudang'))
WebUI.click(findTestObject('Object Repository/Page_Login/btn_LoginSubmit'))

WebUI.comment('Step 2: Menuju modul Pelacakan Armada GPS')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_GPS/nav_Gps'), GlobalVariable.TIMEOUT)
WebUI.click(findTestObject('Object Repository/Page_GPS/nav_Gps'))

WebUI.comment('Step 3: Verifikasi Peta Interaktif & Koridor Rute Jawa Timur')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_GPS/map_Wrapper'), GlobalVariable.TIMEOUT)
WebUI.verifyElementPresent(findTestObject('Object Repository/Page_GPS/card_Truck01'), GlobalVariable.TIMEOUT)

WebUI.comment('Step 4: Lakukan Pembaruan Posisi GPS (Live Ping)')
WebUI.click(findTestObject('Object Repository/Page_GPS/btn_PingGps'))
WebUI.verifyTextPresent('Telemetri GPS Terkini', false)

WebUI.comment('Step 5: Verifikasi Status & Suhu Cold Box TRK-01 (+3.8 C)')
WebUI.verifyTextPresent('On Route', false)
WebUI.verifyTextPresent('+3.8°C', false)
WebUI.verifyTextPresent('25 Menit', false)

WebUI.comment('Step 6: Selesai dan Tutup Browser')
WebUI.click(findTestObject('Object Repository/Page_Dashboard/btn_Logout'))
WebUI.closeBrowser()
