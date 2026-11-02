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

WebUI.comment('=== TC02: Login Gudang Farmasi & Otomasi Redireksi FEFO ===')
WebUI.openBrowser('')
WebUI.maximizeWindow()
WebUI.navigateToUrl(GlobalVariable.BASE_URL)

WebUI.comment('Step 1: Pilih peran demo Gudang Farmasi')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Login/btn_DemoRole_Gudang'), GlobalVariable.TIMEOUT)
WebUI.click(findTestObject('Object Repository/Page_Login/btn_DemoRole_Gudang'))

WebUI.comment('Step 2: Submit login')
WebUI.click(findTestObject('Object Repository/Page_Login/btn_LoginSubmit'))

WebUI.comment('Step 3: Verifikasi role badge menampilkan Pengelola Gudang')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Dashboard/txt_RoleBadge'), GlobalVariable.TIMEOUT)
WebUI.verifyElementText(findTestObject('Object Repository/Page_Dashboard/txt_RoleBadge'), 'Peran: Pengelola Gudang')

WebUI.comment('Step 4: Verifikasi otomatis dialihkan ke tabel FEFO')
WebUI.waitForElementVisible(findTestObject('Object Repository/Page_Inbound/table_Fefo'), GlobalVariable.TIMEOUT)
WebUI.verifyElementPresent(findTestObject('Object Repository/Page_Inbound/btn_OpenInboundModal'), GlobalVariable.TIMEOUT)

WebUI.comment('Step 5: Bersihkan sesi dan tutup')
WebUI.click(findTestObject('Object Repository/Page_Dashboard/btn_Logout'))
WebUI.closeBrowser()
